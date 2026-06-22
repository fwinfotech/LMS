# Implementation Plan: Audit Ledger Wiring, Activity Feed & Trust Page

**Branch**: `042-audit-ledger-activity` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/042-audit-ledger-activity/spec.md`

## Summary

The hash-chained, append-only audit ledger (`packages/audit` — `AuditService.append/list/verify`
over `audit_log`) is fully built and unit/invariant-tested but is never imported by the sync-server, so
the workspace currently has **no** accountable trail. This epic makes the ledger real and projects it
into two read surfaces.

Technical approach in four shippable slices:

1. **Wire `append()` atomically into every mutating handler** (node create/update/delete, edge create,
   doc op commit, doc restore, and any privileged admin action). The hard requirement (FR-008) is that
   the audit entry and the mutation are atomic: a failed append rolls back the mutation, and no
   successful mutation exists without its entry. Today each repository call (`PgNodeRepository`,
   `PgEdgeRepository`, `PgOpLogStore`) runs on its own `pool.query`, and `AuditService.append` opens its
   *own* connection + `BEGIN`/`COMMIT`. To make them one unit we introduce a transaction-scoped
   execution path: a `withTransaction(pool, fn)` helper in `packages/database` and a thin
   **audit port** the sync-server calls inside that transaction (the repos and `AuditService.append` are
   refactored to accept an optional `PoolClient` executor so the existing pool path is preserved).
2. **`GET /v1/audit`** — workspace-scoped, role-gated, cursor-paginated read over `audit_log` in the
   `{ data, meta }` envelope, with actor/action/target/time filters. Adds an `audit:read` action to the
   permissions matrix and an audit viewer UI in `apps/web`.
3. **Activity feed** — a read-only projection in a new `packages/activity` package that merges audit
   entries with CRDT op/version history into one reverse-chronological stream with plain-language
   descriptions, served at `GET /v1/activity` and deep-linking document items into the existing
   time-travel view (`/history`).
4. **Trust/status page** — `GET /v1/audit/verify` and `GET /v1/audit/head` exposing the deterministic
   head-hash + entry count + `verify()` result, rendered as a Lens-D trust page.

The ledger implementation, the append-only DB triggers, and the deterministic `computeHash` are reused
as-is; this epic adds wiring, read endpoints, projections, and UI — it does **not** introduce a second
ledger or a second time-travel engine.

## Technical Context

**Language/Version**: TypeScript (strict everywhere; `noUncheckedIndexedAccess`-grade discipline).
Node.js runtime for the sync-server.

**Primary Dependencies**: Fastify + `ws` (sync-server); raw `pg` + hand-written SQL migration runner
(`packages/database`); Yjs behind `@novaflow/crdt`; React 19 + Vite + TanStack Query + Zustand +
`react-router-dom` (`apps/web`); bare React Native (`apps/mobile`). Domain packages reused:
`@novaflow/audit` (the ledger), `@novaflow/permissions` (RBAC), `@novaflow/graph-core`,
`@novaflow/crdt` + `@novaflow/temporal` (op log + history), `@novaflow/shared-kernel` (`envelope`,
error classes, `Clock`), `@novaflow/api-client` (typed client). New package: `@novaflow/activity`
(framework-agnostic projection/merge logic, reused by web + mobile per Art. X).

**Storage**: PostgreSQL. Existing tables only — `audit_log` (bigserial `seq`, `prev_hash`/`hash`,
`workspace_id`, `actor_id`, `action`, `target`, `payload` jsonb, `ip`, `created`; index
`audit_log_ws_idx (workspace_id, seq)`), `crdt_ops`, `crdt_snapshots`, `nodes`, `edges`. Both
`audit_log` and `crdt_ops` carry `BEFORE UPDATE OR DELETE` append-only triggers
(`novaflow_block_mutation`). No schema change is strictly required; one optional migration adds a
composite index `audit_log (workspace_id, action, actor_id, seq)` to keep filtered reads (FR-010) on an
index rather than a scan.

**Testing**: Vitest with the three configured projects — `unit`, `integration`, `invariants`.
DB-backed tests run against `TEST_DATABASE_URL` and skip cleanly when it is unset (constitution gate).
Web component tests run under the existing `apps/web` Vitest + Testing Library setup.

**Target Platform**: Linux/Node server (sync-server); modern browsers via Vite SPA (`apps/web`); bare
React Native (`apps/mobile`) consumes the same `@novaflow/api-client` + `@novaflow/activity` so the feed
is available cross-platform.

**Project Type**: Web application + shared domain packages in a pnpm/Turborepo monorepo (backend
sync-server, web SPA, RN mobile, plus framework-agnostic TS packages).

**Performance Goals**: `GET /v1/audit` and `GET /v1/activity` serve a page (default 50, max 200 rows)
in < 150 ms p95 against an indexed `(workspace_id, seq)` read. `verify()` is O(n) over a workspace's
chain and is an on-demand admin action (not on the hot path); for large chains it is bounded by a
configurable cap and a "verified through seq N" partial result. The audit append adds one indexed
`INSERT` + a per-workspace advisory lock inside the existing mutation transaction — single-digit-ms
overhead per mutation.

**Constraints**: Append must be atomic with its mutation (FR-008) and must not deadlock under
concurrent mutations in one workspace (per-workspace `pg_advisory_xact_lock` serializes appends — see
Complexity Tracking). Cross-workspace isolation is absolute (Art. II): every audit/activity/verify
query filters by `workspace_id` from the server-resolved principal, never a client value. No 500 on bad
input — bad filters/cursors return machine-readable error codes (Art. IX). UI never blank-screens.

**Scale/Scope**: Per-workspace chains up to ~1M entries are the design target; reads are seq-cursor
paginated and never load a whole chain into memory except inside `verify()` (capped). Scope:
~2 new packages-worth of server code (audit wiring + activity projection), 4 new endpoints, 3 new web
surfaces (audit viewer, activity feed, trust page), and the test matrix below.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| I | Graph integrity & invariants | **PASS** | Named invariant: *"every successful mutation appends exactly one chained entry, and no entry exists for a rejected mutation"* (`audit-wiring.invariant.test.ts`). The ledger records provenance *about* nodes/edges; it adds no new node/edge type and stores no cycle-able edges. |
| II | Multi-tenancy — workspace isolation | **PASS** | `audit_log.workspace_id` is filtered on every read (`list`, `GET /v1/audit`, activity, verify, head) using the principal's `workspaceId`, never a client header/body. Invariant test asserts workspace B's entries are never reachable from A, and that a head-hash from A never validates B's chain. Web purges audit/activity query cache on workspace switch (mirrors existing `WorkspaceSwitcher` behavior). |
| III | Authorization — node/edge RBAC | **PASS** | New `audit:read` action added to `MIN_ROLE` (mapped to `org_admin`+). `GET /v1/audit`, `/verify`, `/head` call `policy.assertCan(..., 'audit:read')`; the member-facing activity feed requires only `node:read` (workspace-internal). Server is sole authority; unauthorized → `ForbiddenError` (machine-readable code), never 500. The actor recorded is the **server-resolved** principal (FR-004), never client-supplied. |
| IV | CRDT correctness | **PASS** | The doc-op-commit and doc-restore appends record provenance only; they do not invent or reorder ops. The activity feed reads the existing op log via `@novaflow/temporal`/`PgOpLogStore` and never fabricates ops. Conflict-card audit entries (Art. IV's "exactly one audit entry" for unresolvable scalars) are now actually written. |
| V | Temporal & append-only | **PASS** (core to this epic) | The epic *relies on* and does not weaken the `audit_log`/`crdt_ops` append-only triggers; an invariant test asserts UPDATE/DELETE on an audit row raises `restrict_violation`. Restores remain new ops. Verification (FR-017) and the head-hash (FR-018/020) make the append-only chain externally attestable. |
| VI | Idempotency & exactly-once | **PASS** | "Exactly one audit entry per successful mutation" is the idempotency property here. Mutations already covered by `Idempotency-Key` (`idempotency.ts`) MUST NOT double-append on retry: because the append is inside the same transaction as the mutation, a replayed idempotent request returns the stored response without re-running the handler, so no second entry is written. Invariant test: retried idempotent create yields one node **and** one audit entry. |
| VII | Sandbox & egress safety | **PASS (not touched)** | No untrusted/third-party code path is added; all audit/activity code is first-party and runs in-process by design. No new egress. (Privileged workflow actions, when they exist, append via the same port — FR-002.) |
| VIII | Privacy & E2EE | **PASS** | FR-021/FR-023: payloads store a **bounded summary**, not unbounded content. Erasure/pseudonymization (Art. VIII crypto-shred) redacts payloads/actor without breaking hashes — verification stays clean because hashing is over stored field values and the sanctioned redaction is hash-preserving (documented in `research.md`); the feed renders a placeholder actor. No E2EE feature is disabled or enabled here. |
| IX | API & error discipline | **PASS** | All four endpoints return the `{ data, meta }` envelope; next-page cursor lives in `meta`. Bad filter/cursor → precise machine-readable error, never 500. Web surfaces unwrap `.data`, map `{ error: { code } }` to typed errors, render an `ErrorBanner`/`ErrorBoundary` (reusing existing `status.tsx` + `error-boundary.tsx`), never blank-screen; 401 triggers exactly one refresh+retry via the existing `api-client` auth path. |
| X | Clean / hexagonal architecture | **PASS** | Projection/merge logic lives in framework-agnostic `@novaflow/activity` (no React/Fastify import), reused by web + mobile. The audit append is reached through an **audit port** so routes depend on an interface, not on `pg` wiring; `AuditService` stays in the domain `@novaflow/audit` package with no infra back-edge. React/RN components remain thin presentation. Strict TS + boundary validation on query params. |

**Result**: All principles PASS. One deviation (introducing a transaction-scoped executor / advisory
lock to satisfy FR-008 atomicity) is justified in Complexity Tracking below — it is required by the
constitution itself (Art. V append-only + the spec's atomicity FR), and the simpler best-effort append
is rejected because it can leave a mutation without its entry.

## Project Structure

### Documentation (this feature)

```text
specs/042-audit-ledger-activity/
├── plan.md              # This file (/speckit-plan output)
├── spec.md              # Feature spec (already written)
├── research.md          # Phase 0: atomicity strategy, hash-preserving redaction, cursor design
├── data-model.md        # Phase 1: audit entry, activity item, chain head (read models)
├── quickstart.md        # Phase 1: drive every mutation → GET /v1/audit → verify head-hash
├── contracts/           # Phase 1: openapi for /v1/audit, /v1/audit/verify, /v1/audit/head, /v1/activity
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/sync-server/src/
├── audit-port.ts                      # NEW: AuditPort interface + AuditServiceAdapter (wraps @novaflow/audit)
├── audit-routes.ts                    # NEW: GET /v1/audit, /v1/audit/verify, /v1/audit/head (envelope, filters, cursor)
├── activity-routes.ts                 # NEW: GET /v1/activity (merged projection)
├── routes.ts                          # EXTEND: append() inside the mutation txn for node/edge/doc/restore handlers
├── app.ts                             # EXTEND: construct AuditPort + register audit/activity routes
├── audit-wiring.invariant.test.ts     # NEW: one entry per mutation, none on reject, chain linear, atomic rollback
├── audit-routes.integration.test.ts   # NEW: envelope, filters, pagination, cross-ws isolation, authz code (no 500)
├── activity-routes.integration.test.ts# NEW: merged stream order, deep-link target, tenant scope
└── trust-routes.integration.test.ts   # NEW: head-hash + verify ok/false(brokenAt), authz, empty workspace

packages/audit/src/
├── audit-service.ts                   # EXTEND: append() accepts optional PoolClient executor (txn-scoped path)
├── redaction.ts                       # NEW: hash-preserving payload/actor redaction helper (Art. VIII)
├── redaction.unit.test.ts             # NEW: redaction leaves verify() ok
└── index.ts                           # EXTEND: export adapter-facing types + redaction

packages/database/src/
├── tx.ts                              # NEW: withTransaction(pool, fn) helper (BEGIN/COMMIT/ROLLBACK)
├── tx.integration.test.ts            # NEW: rollback on error, single-connection guarantee
├── migrations.ts                      # EXTEND (optional): composite index audit_log (workspace_id, action, actor_id, seq)
└── index.ts                           # EXTEND: export withTransaction

packages/graph-core/src/infrastructure/
├── pg-node-repository.ts              # EXTEND: methods accept optional PoolClient executor (default = pool)
└── pg-edge-repository.ts             # EXTEND: same executor seam (preserves existing pool path)

packages/activity/                     # NEW PACKAGE @novaflow/activity (framework-agnostic projection)
├── src/
│   ├── activity-projection.ts         # mergeActivity(auditRecords, crdtOps) → reverse-chron ActivityItem[]
│   ├── describe.ts                    # plain-language description + deep-link target builder
│   ├── activity-projection.invariant.test.ts  # merge order, tenant-safe input, missing-version degrade
│   ├── describe.unit.test.ts          # actor/action/target → human string; placeholder actor
│   └── index.ts
├── package.json
├── tsconfig.json
└── tsup.config.ts

packages/permissions/src/
├── roles.ts                           # EXTEND: add 'audit:read' Action + MIN_ROLE mapping (org_admin)
└── roles.unit.test.ts               # EXTEND: audit:read gating (member denied, admin allowed)

packages/api-client/src/
├── client.ts                          # EXTEND: listAudit(filters,cursor), verifyAudit(), auditHead(), listActivity(cursor)
├── types.ts                           # EXTEND: AuditEntry, AuditPage, ChainHead, VerifyResult, ActivityItem
└── client.unit.test.ts             # EXTEND: typed unwrap + cursor handling

apps/web/src/
├── components/
│   ├── audit-viewer.tsx               # NEW: ledger table + actor/action/target/time filters + cursor paging
│   ├── audit-viewer.unit.test.tsx     # NEW: renders rows, filter re-query, error banner not blank
│   ├── activity-feed.tsx              # NEW: merged feed; document items deep-link to /history?doc=&version=
│   ├── activity-feed.unit.test.tsx    # NEW: order, deep-link href, placeholder actor, error banner
│   ├── trust-page.tsx                 # NEW: head-hash, entry count, verify button → ok/brokenAt status
│   ├── trust-page.unit.test.tsx       # NEW: verified/failed states, authz error banner
│   ├── time-travel.tsx                # EXTEND: accept ?doc=&version= query params for deep-link landing
│   └── app-shell.tsx                  # EXTEND: add Activity / Audit / Trust nav routes (Audit+Trust gated on role)
└── hooks/
    ├── use-audit.ts                   # NEW: TanStack Query hooks for audit page/head/verify
    └── use-activity.ts               # NEW: TanStack Query infinite-query hook for the feed

apps/mobile/                           # (optional, downstream) consumes @novaflow/api-client + @novaflow/activity
```

**Structure Decision**: Web-application + shared-packages monorepo layout (the project's established
shape). Server wiring extends the existing `apps/sync-server/src` (`routes.ts`, `app.ts`) and adds
focused `audit-port.ts` / `audit-routes.ts` / `activity-routes.ts` modules rather than bloating
`routes.ts`. Ledger logic stays in the existing `@novaflow/audit` package (extended, not forked).
Projection logic goes in a **new** framework-agnostic `@novaflow/activity` package so both `apps/web`
and `apps/mobile` reuse it (Art. X), with React/RN components as thin shells. The transaction seam
(`packages/database/tx.ts` + an optional `PoolClient` executor on the repos and `AuditService.append`)
is the minimal addition needed for FR-008 atomicity while preserving every existing non-transactional
call site.

## Complexity Tracking

> Filled because the atomicity requirement (FR-008) forces a transaction seam that the current
> per-call `pool.query` architecture does not provide.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| Introduce a transaction-scoped executor (`withTransaction` + optional `PoolClient` param threaded through `PgNodeRepository`/`PgEdgeRepository`/`PgOpLogStore` and `AuditService.append`) | FR-008/SC-002 require the mutation and its audit append to be atomic — a failed append must roll back the mutation, and no committed mutation may lack its entry. Today each repo call and `AuditService.append` open separate connections/transactions, so they cannot be one atomic unit. | A best-effort post-commit `append()` (append after the mutation returns) was rejected: a crash or append failure between commit and append leaves a mutation with **no** ledger entry, violating SC-002 and the "no gaps a malicious actor could exploit" goal of US1. A second alternative — wrapping in a DB trigger that auto-writes audit rows — was rejected because it cannot see the server-resolved principal (FR-004) or compute the application-defined bounded payload summary (FR-021), and would hide provenance logic in SQL away from the hexagonal domain (Art. X). |
| Per-workspace `pg_advisory_xact_lock` on append (already in `AuditService.append`, retained and now held inside the mutation txn) | FR-007/SC-003 require a strictly linear chain under concurrent mutations in one workspace — two appends must not read the same `prev_hash`. The advisory lock serializes appends per workspace so the chain stays linear. | Optimistic "insert then re-verify/retry on `prev_hash` race" was rejected as more complex and harder to prove under load; a global lock was rejected because it would serialize unrelated workspaces and harm throughput (Art. II independence). The advisory lock is per-`workspace_id`, held only for the append's lifetime within the txn, so cross-workspace mutations stay concurrent. |
