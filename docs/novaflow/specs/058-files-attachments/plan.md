# Implementation Plan: Files & Attachments (Object Storage)

**Branch**: `058-files-attachments` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/058-files-attachments/spec.md`

## Summary

Make files first-class graph citizens. A new framework-agnostic `@novaflow/storage` package defines a
`StoragePort` (`presignUpload`, `presignDownload`, `headObject`, `deleteObject`) with one concrete
S3-compatible adapter (`S3StorageAdapter`, AWS S3 in cloud / MinIO for self-host + local/dev) — honoring
the constitution's "ports before runtimes": the port + a simple adapter ship now, the heavy runtime is
swappable. The roadmap claimed this port exists; it does not — this epic is net-new.

An attachment is a **node** (type `attachment`) whose `properties` carry the file's metadata
(`filename`, `contentType`, `declaredSize`, `storedSize`, `checksum`, `storageKey`, `status`,
`uploadedBy`, `finalizedAt`), and its relationship to a target task/doc/goal/any-node is an **edge**
(type `attached_to`, from attachment → target). Bytes never live in Postgres or in the node — they sit in
object storage under a workspace-prefixed key, reachable only via short-lived signed URLs. The API issues
URLs and tracks metadata; **file bytes never traverse the API process** (FR-002).

The flow is presign → direct-PUT → finalize: a new set of `/v1` routes (`POST /v1/attachments`
[presign + create `pending` node],  `POST /v1/attachments/:id/finalize`, `POST
/v1/attachments/:id/download-url`, `GET /v1/nodes/:id/attachments` [list by traversal], `DELETE
/v1/attachments/:id` [detach + soft-delete + delete object]) mounted in `apps/sync-server/src/routes.ts`,
all on the existing `{ data, meta }` envelope with machine-readable error codes, `Idempotency-Key` on the
unsafe writes, and append-only `audit_log` entries for finalize / download-issued / removal. A durable
reaper sweeps abandoned `pending` attachments (presigned but never finalized past a TTL), removing the
node and any partial object so they never surface in listings or quotas (FR-017).

Authorization is enforced server-side from the resolved `Principal` (delivered by **dependency 041**):
presign/finalize require modify rights on the **target** entity, download/list require read rights on the
target, and removal requires uploader-or-admin via the existing `PolicyService.canModifyNode`
ownership check — for which the attachment node records `uploadedBy` (= `created_by`) so ownership is
*enforced, not merely modeled*. Cross-workspace requests respond as if the resource does not exist.

Client logic (presign-call → direct-PUT-with-progress → finalize, download, list, remove) lives once in
`@novaflow/api-client` and is reused by a thin web surface (drag-and-drop / picker on the node inspector,
progress, inline error banner) and a thin mobile surface (camera/library/document picker). The approach
is additive: attachments and links reuse the existing `nodes`, `edges`, and `audit_log` tables and their
append-only / workspace-scoped guarantees; one small migration adds object-storage config metadata and
the partial index that backs the reaper — no bytea file storage in Postgres.

## Technical Context

**Language/Version**: TypeScript (strict) on Node.js; ESM throughout the pnpm workspaces + Turborepo
monorepo.

**Primary Dependencies**: Fastify + `ws` (sync-server); raw `pg` + the hand-written SQL migration runner
(`packages/database/src/migrations.ts`, `migrate.ts`); `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`
(S3/MinIO adapter — the only third-party runtime dependency, isolated inside `@novaflow/storage`); Node
`crypto` for checksum/key generation; existing domain packages `@novaflow/graph-core` (`GraphService`,
`PgNodeRepository`/`PgEdgeRepository` for attachment nodes + `attached_to` edges), `@novaflow/permissions`
(`PolicyService`, `roles.ts` matrix), `@novaflow/audit` (`AuditService`), `@novaflow/shared-kernel`
(`DomainError` taxonomy, `envelope`), `@novaflow/api-client` (shared client logic). React 19 + Vite +
TanStack Query + Zustand (web); bare React Native (mobile). Boundary validation via Fastify JSON-schema
(server) and the existing typed client (`api-client`).

**Storage**: Two tiers. (1) Metadata + graph: PostgreSQL via raw `pg`, reusing `nodes` (attachment
metadata as a `properties` jsonb), `edges` (`attached_to`), `audit_log` (security events), and
`idempotency_keys` (finalize exactly-once) — no shape change. New migration `0005_attachments` (follows
`0004_auth` from epic 041) adds a partial index `nodes (workspace_id, created) WHERE type='attachment'
AND properties->>'status'='pending' AND deleted IS NULL` to make the reaper scan cheap, and a
`storage_config` table (`workspace_id`, `bucket`, `prefix`, optional per-workspace overrides) for
FR-018 config; `schema.ts` `TABLES` + `TRUNCATE_ORDER` gain `storage_config`. (2) Bytes: an S3-compatible
object store (MinIO in local/dev/self-host, AWS S3 in cloud) reached **only** through the `StoragePort`
via signed URLs — never proxied through Node.

**Testing**: Vitest with the existing three projects — `unit`, `integration`, `invariants`
(`vitest.config.ts`). DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset
(via `packages/database/src/testing/harness.ts`). The S3 adapter is tested against an in-memory/fake
`StoragePort` for unit/invariant runs and (optionally) a real MinIO when `TEST_S3_ENDPOINT` is set, so the
suite never hard-depends on a running object store. Adversarial red-team pass required — this epic touches
authorization, idempotency, tenant isolation, and signed-URL (capability) safety, all flagged risky
slices.

**Target Platform**: Linux/Node server (sync-server); modern browsers (web SPA, Vite); iOS/Android (bare
React Native). S3-compatible object store as an external runtime.

**Project Type**: Web service + web app + mobile app in one monorepo (shared-core / thin-shell).

**Performance Goals**: SC-001 — a ≤10 MB attachment is `ready` end-to-end in <30 s over a normal
connection, with zero bytes through the API. Each API call is O(1) indexed work: presign/finalize are a
single node read/write + one `StoragePort` call; list is one adjacency-indexed `edges_in_idx` traversal
plus a node fetch; the reaper uses the new partial index. Signed-URL minting is local crypto (no network
round-trip to the store for presign).

**Constraints**: Never a `500` for foreseeable bad input *or* an expected outage path (Art. IX) —
oversized/disallowed-type/declared-actual-mismatch/target-deleted/store-unreachable all return typed
machine-readable errors. Signed URLs are short-lived (default upload TTL 15 min, download TTL 5 min,
configurable per FR-018) and single-object scoped so they cannot be repurposed or replayed past expiry.
Per-file size limit (default 25 MB) and content-type allow-list (executables excluded) are enforced at
**presign** (declared) and again at **finalize** (actual, via `headObject`). The S3 SDK runs inside
`@novaflow/storage` only — Fastify handlers never import it directly (Art. X). Storage credentials come
from env/config, never from client input (FR-018).

**Scale/Scope**: 1 new package (`@novaflow/storage`); ~5 new `/v1` routes; extensions to `graph-core`
usage (attachment node + `attached_to` edge helpers), `permissions` (target-scoped authz helper),
`api-client` (attachments client + DTOs), sync-server (routes + reaper wiring), web (upload surface on the
node inspector), mobile (picker surface); 1 DB migration (`0005_attachments`). v1 scope: single-PUT upload
within the size cap — multipart/resumable upload and antivirus/content scanning are explicitly deferred
(the `pending`→`ready` finalize gate is the intended future scan insertion point).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| I | Graph integrity & invariants (NON-NEGOTIABLE) | **PASS** | An attachment is a `node` (type `attachment`); its link to a task/doc/goal is an `attached_to` `edge` — nodes/edges are the only model, no duplication (FR-003, FR-004). The same logical file attached to two entities is two attachment nodes, so removing one never destroys the other's bytes (FR-004 assumption, edge case "same content on two entities"). Named invariant: `packages/storage/src/storage-port.invariant.test.ts` (URLs single-object scoped, expiry honored) + `apps/sync-server/src/attachments.invariant.test.ts` (one `attached_to` edge per attachment; removal preserves siblings). |
| II | Multi-tenancy / workspace isolation (NON-NEGOTIABLE) | **PASS** | Attachment node, `attached_to` edge, and the stored-object key all carry / are prefixed by `workspace_id` (FR-005). Presign/finalize/download/list/remove resolve the target and attachment **within the principal's workspace only** via `GraphService` (which scopes every query by `workspaceId`); a cross-workspace target or attachment id responds as if it does not exist — no existence/content leak (edge cases "Cross-workspace target", US2 scenario 4). The S3 key is built from `workspace_id/prefix/...` so a signed URL can never address another tenant's prefix. Invariant: extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` to the five attachment routes (SC-002). |
| III | Authorization / RBAC (NON-NEGOTIABLE) | **PASS** | Every file op is gated server-side from the resolved `Principal` (Art. III, dependency 041): presign/finalize require modify rights on the **target** entity, download/list require **read** rights on the target, removal requires uploader-or-admin via the existing `PolicyService.canModifyNode` (ownership-aware). The attachment node records `uploadedBy` (= `created_by`) so removal ownership is **enforced, not merely modeled** (spec Assumptions, FR-013, FR-014). Guests cannot upload (US1 scenario 5). Client role drives UI affordances only. Invariant: `apps/sync-server/src/attachments-authz.invariant.test.ts` — guest-cannot-upload, non-owner-member-cannot-remove, read-needed-for-download (SC-003). |
| IV | CRDT correctness | **N/A** | Attachments are immutable metadata records, not collaborative text/scalars; no Yjs ops are introduced. (Comments/annotations on a file, if ever, would ride the existing CRDT path — out of scope here.) |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | Upload-finalized, download-issued, and attachment-removed each append exactly one `audit_log` entry via the existing `AuditService` (actor, workspace, target, timestamp) — FR-016, SC-006. Removal is a **soft-delete** of the node + object delete; it never mutates or deletes prior audit history (the `0002_append_only` triggers already block UPDATE/DELETE on `audit_log` and are reused). Attachment status transitions `pending → ready → removed` are forward-only. |
| VI | Idempotency & exactly-once | **PASS** | Finalize and presign-create are unsafe writes carrying `Idempotency-Key` via the existing `registerIdempotency` hook (FR-009). Finalize is additionally naturally idempotent: a second call on an already-`ready` attachment returns the same `ready` result rather than duplicating — exactly one `ready` node and one set of bytes per logical upload (edge case "Duplicate finalize", SC-004). Removal is idempotent and succeeds even if the object is already gone (FR-013, edge case "Removal when bytes already gone"). |
| VII | Sandbox & egress safety | **PASS** | No untrusted/third-party code executes in-process. The only third-party runtime (the AWS S3 SDK) is wrapped behind `StoragePort` inside `@novaflow/storage`; it makes outbound calls **only** to the configured, admin-set storage endpoint (deny-by-default egress posture — no client-influenced URLs). Because bytes flow client↔store directly (FR-002), no large file body is buffered on the API event loop where it could starve it. |
| VIII | Privacy & E2EE | **PASS (bounded)** | Attachment bytes are part of a subject's bounded subgraph: erasure deletes the stored object and crypto-shreds/soft-deletes the node while leaving the append-only audit intact (consistent with Art. V/VIII; full erasure tooling is the GDPR epic's responsibility, this epic ensures the object + node are erasable and the key is not a back-channel). E2EE-project behavior follows the §6.4 matrix; no plan-level conflict. |
| IX | API & error discipline | **PASS** | All five routes use `{ data, meta }`, machine-readable `ErrorCode`s (`VALIDATION_FAILED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `INVALID_STATE_TRANSITION`, `QUOTA_EXCEEDED` for oversize, plus a storage-unavailable code), `/v1` versioning, and `Idempotency-Key` on unsafe writes via the existing error→envelope handler — never a `500` for bad input or a foreseeable store outage (FR-015, SC-007, edge case "Storage backend unavailable"). All inputs (filename, contentType, declaredSize, target id, attachment id) are validated at the boundary with Fastify JSON-schema (FR-022). Web/mobile render an inline banner/boundary on failure, never a blank screen (FR-019/020, SC-008). |
| X | Clean / hexagonal architecture | **PASS** | `StoragePort` is a port; `S3StorageAdapter` is its adapter — domain depends on the port, not the SDK (FR-001). Cross-module extension is via the port + `GraphService`, no back-edge. Client upload/download/list logic lives once in `@novaflow/api-client` and is reused by web + mobile; React/RN components are thin presentation (FR-021). Strict TS, boundary validation, gated by `pnpm turbo run typecheck lint build` + Vitest unit/integration/invariants. |

No constitutional deviations require Complexity Tracking (see below).

## Project Structure

### Documentation (this feature)

```text
specs/058-files-attachments/
├── spec.md              # Feature specification (already written)
├── plan.md              # This file (/speckit.plan output)
├── research.md          # Phase 0 — S3 presign mechanics (PUT vs POST policy), TTL/limit defaults, reaper scheduling, MinIO-vs-S3 parity, content-type allow-list
├── data-model.md        # Phase 1 — Attachment node props, attached_to edge, StoragePort interface, status state machine, audit actions, storage key scheme
├── quickstart.md        # Phase 1 — presign → direct PUT → finalize → list → download → remove walkthrough (with MinIO dev setup)
├── contracts/           # Phase 1 — JSON-schemas for the five attachment routes (request bodies + envelope responses) + StoragePort TS contract
└── tasks.md             # Phase 2 — /speckit.tasks output (NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
packages/storage/                             # NEW package @novaflow/storage (port + S3 adapter, framework-agnostic)
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts                              # barrel: StoragePort, S3StorageAdapter, MemoryStorageAdapter, key helpers, config types
│   ├── storage-port.ts                       # PORT: presignUpload / presignDownload / headObject / deleteObject + types (FR-001)
│   ├── keys.ts                               # workspace-prefixed object-key builder + parser (Art. II), checksum helpers
│   ├── s3-adapter.ts                         # ADAPTER: @aws-sdk/client-s3 + s3-request-presigner (AWS S3 / MinIO) — the ONLY SDK import
│   ├── s3-adapter.integration.test.ts        # DB-free; runs against real MinIO when TEST_S3_ENDPOINT set, else skips
│   ├── memory-adapter.ts                     # in-memory fake StoragePort for unit/invariant suites (no external store)
│   ├── config.ts                             # StorageConfig (bucket, prefix, endpoint, creds, upload/download TTL, size cap, allow-list) from env (FR-018)
│   ├── config.unit.test.ts                   # defaults (25MB / 15m / 5m / allow-list) + env override parsing
│   └── storage-port.invariant.test.ts        # INVARIANT: presigned URL is single-object scoped + honors expiry; no cross-prefix key (SC-002 support)
│
apps/sync-server/src/
├── routes-attachments.ts                     # NEW — the five routes; uses GraphService + StoragePort + AuditService + PolicyService
├── attachments-service.ts                    # NEW — presign/finalize/list/download/remove application logic (thin orchestration over port + graph)
├── attachment-reaper.ts                      # NEW — durable sweep of pending attachments past TTL (deletes node + partial object) (FR-017)
├── routes.ts                                 # CHANGED — register routes-attachments; instantiate StoragePort from config
├── app.ts                                    # CHANGED — start the reaper interval (guarded; off in tests) and inject StoragePort dep
├── attachments-routes.integration.test.ts    # NEW — presign→finalize→list→download→remove happy path + oversize/wrong-type/duplicate-finalize/store-down
├── attachments-authz.invariant.test.ts       # NEW INVARIANT — guest-no-upload, non-owner-no-remove, read-gate-on-download (SC-003)
├── attachments.invariant.test.ts             # NEW INVARIANT — one attached_to edge per attachment; removing one preserves siblings; reaper hides pending (SC-005)
├── api-tenant-scope.invariant.test.ts        # EXTENDED — the five attachment routes can't cross workspaces (SC-002)
├── idempotency.invariant.test.ts             # EXTENDED — finalize retried N× yields exactly one ready attachment (SC-004)
└── guards.ts                                 # REUSED — requirePrincipal / policyPrincipal unchanged
│
packages/permissions/src/
├── policy.ts                                 # REUSED — canModifyNode (ownership) governs removal; add helper assertCanReadTarget / assertCanModifyTarget if needed
├── policy.unit.test.ts                       # EXTENDED/NEW — target-scoped read vs modify decisions for attachment ops
└── index.ts                                  # CHANGED if a helper is added
│
packages/api-client/src/
├── attachments.ts                            # NEW — shared client: requestUpload → putBytes(onProgress) → finalize; downloadUrl; list; remove (FR-021)
├── attachments.unit.test.ts                  # NEW — happy path + error mapping (oversize/type/expired) against a fake transport
├── types.ts                                  # EXTENDED — Attachment, PresignResult, DownloadUrl DTOs
└── index.ts                                  # CHANGED — export the attachments client + DTOs
│
packages/database/src/
├── migrations.ts                             # CHANGED — append { name: '0005_attachments', sql: ATTACHMENTS } (pending partial index + storage_config table)
└── schema.ts                                 # CHANGED — add 'storage_config' to TABLES + TRUNCATE_ORDER (harness reset)
│
apps/web/src/
├── components/attachment-list.tsx            # NEW — lists ready attachments (name/type/size/uploader/time), download + remove (if permitted)
├── components/attachment-uploader.tsx        # NEW — drag-and-drop + picker, progress, inline error banner (never blank screen) (FR-019)
├── components/attachment-uploader.unit.test.tsx  # NEW — progress shown; oversize → inline banner + no orphaned ready entry (SC-008)
├── components/node-inspector.tsx             # CHANGED — mount the attachments section on a node's detail view
├── hooks/use-attachments.ts                  # NEW — TanStack Query hook over the api-client attachments module (list/upload/remove)
└── components/error-boundary.tsx             # REUSED — failure surfaces as banner/boundary (Art. IX)
│
apps/mobile/src/                              # NEW thin surface (shared client reused; no duplicated upload logic)
├── attachments/attachment-picker.ts          # NEW — camera/library/document pick → shared api-client upload flow (FR-020)
└── attachments/attachment-list.ts            # NEW — list + open a permitted attachment via download URL
```

**Structure Decision**: Web-service + web-app + mobile monorepo (already established). The HOW centers on
a new framework-agnostic `@novaflow/storage` package that owns the `StoragePort` and its S3/MinIO adapter
(the only place the AWS SDK is imported — Art. VII/X), keeping Fastify handlers thin and the storage
runtime swappable. Attachments and links reuse the existing `nodes` / `edges` / `audit_log` /
`idempotency_keys` tables (Art. I/II/V/VI) rather than introducing file tables; only a reaper-supporting
partial index and a small `storage_config` table need DDL (`0005_attachments`). All client upload/download
logic lives once in `@novaflow/api-client` and is consumed by thin web and mobile presentation shells
(Art. X, FR-021).

## Complexity Tracking

> No constitutional deviations. This epic is additive: it reuses existing seams (`GraphService`,
> `PolicyService`, `AuditService`, `registerIdempotency`, the role matrix, the error→envelope handler) and
> existing tables (`nodes`, `edges`, `audit_log`, `idempotency_keys`) for all metadata and links. The one
> new package (`@novaflow/storage`) is mandated by the constitution's "ports before runtimes" and "domain
> has no infrastructure dependency" — it exists precisely to keep the S3 SDK out of the domain and the API
> handlers. No table is dropped or reshaped; bytes never enter Postgres. Section intentionally empty.
