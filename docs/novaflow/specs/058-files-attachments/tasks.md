# Tasks: Files & Attachments (Object Storage)

**Feature Branch**: `058-files-attachments`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/058-files-attachments/`

**Prerequisites**: plan.md (required), spec.md (required for user stories). research.md / data-model.md / quickstart.md / contracts/ are Phase 0/1 artifacts the plan enumerates; the tasks below are derived from spec.md (US1–US5, FR-001..FR-022, SC-001..SC-008, Edge Cases) and plan.md (Project Structure, Constitution Check, Technical Context).

**Tests**: REQUIRED. This project's constitution (Principle I + Quality Gates) mandates at least one named safety-invariant test per feature, plus unit/integration coverage across the Vitest `unit` / `integration` / `invariants` projects. Test tasks are first-class below and carry real file paths. DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset; the S3 adapter test skips when `TEST_S3_ENDPOINT` is unset.

## Safety invariants proven by this epic

This feature proves the following named safety invariants (each has a dedicated `*.invariant.test.ts`):

- **INV-SIGNED-URL-SCOPED** — every presigned URL is scoped to exactly one object key and stops working past its TTL; an upload URL cannot be repurposed to write a second/different key, and a stored key can never address another tenant's prefix. Proven in `packages/storage/src/storage-port.invariant.test.ts`.
- **INV-BYTES-NOT-IN-API** — file bytes never traverse the API process: upload/download flow client↔store via signed URLs only; no route accepts or returns a file body (FR-002, SC-001). Proven in `apps/sync-server/src/attachments.invariant.test.ts`.
- **INV-ONE-EDGE-PER-ATTACHMENT** — each `attachment` node has exactly one `attached_to` edge; removing one attachment leaves sibling attachments (and the identical bytes attached to another entity) intact (FR-004, US3 scenario 4). Proven in `apps/sync-server/src/attachments.invariant.test.ts`.
- **INV-FINALIZE-EXACTLY-ONCE** — a finalize retried N× yields exactly one `ready` attachment and one set of stored bytes, never duplicates (FR-009, SC-004). Proven in `apps/sync-server/src/idempotency.invariant.test.ts` (extended).
- **INV-WORKSPACE-ISOLATION** — no attachment node, `attached_to` edge, signed URL, listing, or removal crosses a workspace boundary; a cross-workspace target or attachment id responds as if it does not exist — no existence/content leak (Art. II, FR-005, SC-002). Proven in `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (extended).
- **INV-FILE-AUTHZ** — guests cannot upload; non-owner members without elevated role cannot remove; download/list require read on the linked entity; client-supplied role never decides access (Art. III, FR-014, SC-003). Proven in `apps/sync-server/src/attachments-authz.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on another incomplete task).
- **[Story]**: Which user story this task serves (US1 = attach/upload P1; US2 = download/preview P1; US3 = list/remove P2; US4 = web upload UI P2; US5 = mobile upload UI P3; FND = foundational/shared; SETUP; POLISH).
- Every task names an exact NovaFlow file path under `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the new `@novaflow/storage` package and its third-party SDK dependency so all stories can build against the `StoragePort`. No domain/route logic yet.

- [ ] T001 [P] [SETUP] Scaffold the new framework-agnostic `@novaflow/storage` package: create `packages/storage/package.json`, `packages/storage/tsconfig.json`, `packages/storage/tsup.config.ts`, and empty `packages/storage/src/index.ts` (mirror the build/export config of an existing leaf package such as `packages/conflicts`). No `pg`/`react` deps; the AWS SDK is the only third-party runtime dep and is confined to this package.
- [ ] T002 [P] [SETUP] Add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` to `packages/storage/package.json` dependencies (the ONLY place these are imported across the monorepo — Art. VII/X), and confirm no other workspace package depends on them.
- [ ] T003 [SETUP] Wire the new package into the workspace: confirm `pnpm-workspace.yaml` globs cover `packages/storage`, run `pnpm install` to register it and the SDK, and verify `pnpm turbo run build` resolves `@novaflow/storage` (depends on T001, T002).

**Checkpoint**: `@novaflow/storage` skeleton builds and is a resolvable workspace dependency; the AWS SDK is installed and isolated.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The `StoragePort` + adapters, storage config, DB migration (reaper index + `storage_config`), permission helpers, and `attachment`/`attached_to` graph-type recognition that EVERY user story depends on. No user story endpoint can ship until this phase is complete.

**⚠️ CRITICAL**: No US1–US5 work begins until this phase is done.

### Storage port, config, and adapters

- [ ] T004 [FND] Define the `StoragePort` interface + types in `packages/storage/src/storage-port.ts`: `presignUpload({ key, contentType, maxSize, ttlSec })`, `presignDownload({ key, ttlSec, filename, contentType })`, `headObject(key)` → `{ size, contentType, checksum } | null`, `deleteObject(key)` (idempotent — missing object is success). All operations are single-object-key scoped (FR-001, FR-002, FR-010, FR-013).
- [ ] T005 [P] [FND] Implement the workspace-prefixed object-key builder/parser in `packages/storage/src/keys.ts`: `buildKey(workspaceId, attachmentId)` → `{prefix}/{workspaceId}/{attachmentId}` and a parser that asserts a key belongs to a given `workspaceId` (Art. II); add content-checksum helper over Node `crypto` (depends on T004).
- [ ] T006 [P] [FND] Implement `StorageConfig` loader in `packages/storage/src/config.ts`: read bucket, prefix, endpoint, region, credentials, upload-URL TTL, download-URL TTL, per-file size cap, and content-type allow-list from env with the spec defaults (25 MB, 15 min upload TTL, 5 min download TTL, common doc/image/data allow-list, executables excluded) — never from client input (FR-018).
- [ ] T007 [P] [FND] Unit-test config defaults + env-override parsing in `packages/storage/src/config.unit.test.ts` (unit project): asserts the 25 MB / 15 m / 5 m / allow-list defaults and that each env var overrides correctly; malformed values fail closed (depends on T006).
- [ ] T008 [FND] Implement the in-memory fake `MemoryStorageAdapter` in `packages/storage/src/memory-adapter.ts` for unit/invariant suites (no external store): tracks objects by key, mints opaque single-key URLs with an expiry, enforces declared `maxSize`/`contentType` on a simulated PUT, and `headObject`/`deleteObject` behave like S3 (depends on T004, T005).
- [ ] T009 [FND] Implement the `S3StorageAdapter` in `packages/storage/src/s3-adapter.ts` using `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (AWS S3 / MinIO): single-object presigned PUT (with content-length-range and content-type constraints), presigned GET (with response-content-disposition filename + content-type), `headObject` via `HeadObjectCommand`, idempotent `deleteObject`. The ONLY SDK import in the repo (depends on T004, T005, T006).
- [ ] T010 [FND] Export `StoragePort`, `S3StorageAdapter`, `MemoryStorageAdapter`, key helpers, `StorageConfig`, and error/result types from `packages/storage/src/index.ts` (depends on T004, T005, T006, T008, T009).
- [ ] T011 [P] [FND] **INVARIANT** `packages/storage/src/storage-port.invariant.test.ts` (invariants project): proves **INV-SIGNED-URL-SCOPED** against `MemoryStorageAdapter` — a presigned upload URL writes only its one key and rejects a different/second key (no repurpose), a URL fails after its TTL, and `buildKey`/parser refuse a key whose `workspaceId` prefix differs (no cross-prefix). Write FIRST; must FAIL before T008.
- [ ] T012 [P] [FND] DB-free S3 adapter integration test in `packages/storage/src/s3-adapter.integration.test.ts` (integration project): runs against a real MinIO when `TEST_S3_ENDPOINT` is set (presign-PUT → GET → head → delete round-trip), else skips cleanly (depends on T009).

### Database, permissions, and graph-type recognition

- [ ] T013 [FND] Add migration `0005_attachments` to `packages/database/src/migrations.ts` (after `0004_auth` from epic 041): create the partial index `nodes (workspace_id, created) WHERE type = 'attachment' AND properties->>'status' = 'pending' AND deleted IS NULL` to back the reaper (FR-017), and create table `storage_config` (`workspace_id uuid NOT NULL`, `bucket text NOT NULL`, `prefix text NOT NULL`, optional override columns, PK `workspace_id`) for FR-018. No bytea file storage; reuses `nodes`/`edges`/`audit_log`/`idempotency_keys`.
- [ ] T014 [FND] Add `'storage_config'` to `TABLES` and `TRUNCATE_ORDER` in `packages/database/src/schema.ts` so the test harness resets it (depends on T013).
- [ ] T015 [P] [FND] Migration integration test in `packages/database/src/schema.integration.test.ts` (extend, integration project): asserts the `0005_attachments` partial index and `storage_config` table exist after `runMigrations`, and the partial index predicate matches only pending attachment nodes. Skips without `TEST_DATABASE_URL` (depends on T013, T014).
- [ ] T016 [P] [FND] Add storage Actions to `packages/permissions/src/roles.ts` and `MIN_ROLE`: `attachment:create` (presign/finalize → member+), `attachment:read` (download/list → member+, the read tier), `attachment:remove` (member+ but ownership-gated at the call site); export them via `packages/permissions/src/index.ts` if individual actions are re-exported.
- [ ] T017 [FND] Add target-scoped authz helpers to `packages/permissions/src/policy.ts`: `assertCanModifyTarget(principal, targetNode)` (presign/finalize gate) and `assertCanReadTarget(principal, targetNode)` (download/list gate), plus reuse `canModifyNode` (ownership-aware) for removal where the attachment's `uploadedBy` = `created_by`; export any new helper from `packages/permissions/src/index.ts` (depends on T016).
- [ ] T018 [P] [FND] Extend `packages/permissions/src/roles.unit.test.ts` (unit project): assert `attachment:create`/`attachment:read`/`attachment:remove` are denied for guest and allowed for member/admin/owner, and `policy.unit.test.ts` (extend/new) covers `assertCanModifyTarget` vs `assertCanReadTarget` and ownership-gated removal (depends on T016, T017).
- [ ] T019 [P] [FND] Register `attachment` (node type) and `attached_to` (edge type) in `packages/graph-core/src/domain/` (node-types / edge-types): `attached_to` is recognized but is NOT a dependency/impact/system-durable edge (it must not enter cycle/impact traversal); add/extend the edge-types unit test to confirm `attached_to` is excluded from the dependency set.

**Checkpoint**: `StoragePort` + S3/Memory adapters, config, reaper index, `storage_config`, permission Actions/helpers, and graph-type recognition all exist and are tested. US1–US5 can now proceed.

---

## Phase 3: User Story 1 — Attach a file to a task (upload) (Priority: P1) 🎯 MVP

**Goal**: A member presigns an upload for a target they can modify, gets a `pending` attachment node linked by an `attached_to` edge and a single-use signed upload URL, PUTs bytes direct to the store, finalizes (idempotently, with size/type re-check via `headObject`), and the attachment becomes `ready` and listable — with zero bytes through the API.

**Independent Test**: As a member, `POST /v1/attachments` for a task with filename/contentType/declaredSize within limits → receive a signed upload URL + attachment id in `pending`; PUT bytes to the URL; `POST /v1/attachments/:id/finalize` → attachment flips to `ready` with stored size + checksum; `GET /v1/nodes/:taskId/attachments` returns exactly one `ready` attachment linked by one `attached_to` edge; a guest's presign is rejected with a machine-readable authorization error and creates no node.

### Tests for User Story 1 (write FIRST; ensure they FAIL before implementation)

- [ ] T020 [P] [US1] Service unit tests in `apps/sync-server/src/attachments-service.unit.test.ts` (unit project) against `MemoryStorageAdapter` + a fake graph/audit: presign creates a `pending` node + one `attached_to` edge and returns a single-key URL (Acc 1); presign refuses oversized declared size and disallowed content type, creating no node (Acc / FR-007); finalize verifies `headObject` and re-checks actual size/type, flips to `ready`, records storedSize+checksum (Acc 3 / FR-008); finalize on a declared/actual mismatch refuses and never marks `ready` (edge case).
- [ ] T021 [P] [US1] Endpoint integration tests in `apps/sync-server/src/attachments-routes.integration.test.ts` (integration project): full presign → (simulated direct-PUT) → finalize → list happy path (Acc 1–4); oversize at presign and disallowed type at presign → machine-readable error, no node (FR-007, SC-007); finalize when target task was deleted mid-upload → graceful machine-readable error, no orphan `ready` (edge case); store-unavailable on finalize → typed error, never 500, no `ready` node with no bytes (edge case / FR-015). Skips without `TEST_DATABASE_URL`.
- [ ] T022 [P] [US1] **INVARIANT** `apps/sync-server/src/attachments-authz.invariant.test.ts` (invariants project): proves **INV-FILE-AUTHZ** for upload — a guest's `POST /v1/attachments` is rejected and creates no node (Acc 5 / SC-003); a member without modify rights on the target is rejected; client-supplied role never elevates.
- [ ] T023 [P] [US1] **INVARIANT** start `apps/sync-server/src/attachments.invariant.test.ts` (invariants project): proves **INV-ONE-EDGE-PER-ATTACHMENT** (one `attached_to` per attachment after presign) and **INV-BYTES-NOT-IN-API** (no attachment route accepts or returns a file body; presign/finalize carry metadata + URLs only) (FR-002, FR-004, SC-001).
- [ ] T024 [P] [US1] Extend `apps/sync-server/src/idempotency.invariant.test.ts` (invariants project): proves **INV-FINALIZE-EXACTLY-ONCE** — finalize retried N× with the same `Idempotency-Key` (and a re-call on an already-`ready` attachment) yields exactly one `ready` node and one set of stored bytes (FR-009, SC-004, edge case "Duplicate finalize").
- [ ] T025 [P] [US1] Extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (invariants project): proves **INV-WORKSPACE-ISOLATION** for `POST /v1/attachments` and `POST /v1/attachments/:id/finalize` — a cross-workspace target id or attachment id responds as if it does not exist (Acc / SC-002, edge case "Cross-workspace target").
- [ ] T026 [P] [US1] Shared-client unit tests in `packages/api-client/src/attachments.unit.test.ts` (unit project) against a fake transport: `requestUpload → putBytes(onProgress) → finalize` happy path; error mapping for oversize/disallowed-type/expired-URL to typed errors; finalize idempotent-retry path (depends on contract shape from T031).

### Implementation for User Story 1

- [ ] T027 [US1] Implement the application service `apps/sync-server/src/attachments-service.ts`: `presign(principal, targetId, filename, contentType, declaredSize)` — validate limits, `assertCanModifyTarget`, create `pending` `attachment` node (`uploadedBy = created_by`, workspace-scoped) + one `attached_to` edge via `GraphService`, build the key (`@novaflow/storage` keys), call `StoragePort.presignUpload`; `finalize(principal, attachmentId, idempotencyKey)` — `headObject`, re-check size/type, flip to `ready` with storedSize+checksum, write `attachment.finalized` audit, idempotent on re-call (depends on T004–T010, T013–T017, T019).
- [ ] T028 [US1] Implement `POST /v1/attachments` (presign+create) and `POST /v1/attachments/:id/finalize` in new `apps/sync-server/src/routes-attachments.ts`: Fastify JSON-schema validates body/params (filename, contentType, declaredSize, targetId, attachmentId) (FR-022); `requirePrincipal` + `policyPrincipal`; `Idempotency-Key`-aware finalize; cross-workspace/unknown target or id → `NotFoundError`; oversize → `QUOTA_EXCEEDED`, disallowed type/mismatch → `VALIDATION_FAILED`/`INVALID_STATE_TRANSITION`, store-down → storage-unavailable code; every response on the `{ data, meta }` envelope, never 500 for foreseeable input/outage (FR-015) (depends on T027).
- [ ] T029 [US1] Register `routes-attachments` and construct the `StoragePort` (S3 in prod, configurable) + `AttachmentsService` in `apps/sync-server/src/routes.ts` (depends on T028).
- [ ] T030 [US1] Inject the `StoragePort` dependency in `apps/sync-server/src/app.ts` (built from `StorageConfig`; the reaper interval is wired later in US3) (depends on T029).
- [ ] T031 [US1] Add the shared client to `packages/api-client/src/attachments.ts`: `requestUpload(targetId, file meta)` → `putBytes(url, blob, onProgress)` (direct HTTP PUT, no API proxy) → `finalize(attachmentId)`; typed unwrap + `{ error: { code } }` mapping + 401 single refresh+retry; add `Attachment`/`PresignResult` DTOs to `packages/api-client/src/types.ts` and export from `packages/api-client/src/index.ts` (depends on T028 for contract shape; satisfies T026).

**Checkpoint**: US1 is fully functional and independently testable — presign → direct-PUT → finalize, one node + one edge, idempotent, size/type-gated, authz-gated, workspace-isolated, audited, zero bytes through the API. This is the shippable MVP.

---

## Phase 4: User Story 2 — Download / preview an attachment (Priority: P1)

**Goal**: A user who can read the linked entity gets a short-lived, single-object signed download URL for a `ready` attachment; non-`ready` attachments and cross-workspace/unreadable requests are refused with distinct machine-readable errors; a `download.issued` audit entry is written.

**Independent Test**: Request a download URL for a `ready` attachment on a readable task → receive a short-lived single-object URL + expiry; fetch it and confirm bytes match the upload and advertise the stored content type + original filename; a `pending` attachment refuses with a not-yet-available code; a principal in workspace B requesting workspace A's attachment id is answered as if it does not exist.

### Tests for User Story 2 (write FIRST; ensure they FAIL before implementation)

- [ ] T032 [P] [US2] Service unit tests in `apps/sync-server/src/attachments-service.unit.test.ts` (extend, unit project): `downloadUrl(principal, attachmentId)` returns a single-object URL + expiry for a `ready` attachment, refuses a `pending`/`removed` attachment with a distinct code (Acc 3 / FR-011), and refuses when the principal cannot read the linked entity (FR-011).
- [ ] T033 [P] [US2] Endpoint integration tests in `apps/sync-server/src/attachments-routes.integration.test.ts` (extend, integration project): `POST /v1/attachments/:id/download-url` returns a short-lived URL for a `ready` attachment (Acc 1–2); `pending` → not-available code (Acc 3); a `download.issued` audit row is written; store-unreachable → typed error not 500. Skips without `TEST_DATABASE_URL`.
- [ ] T034 [P] [US2] Extend `apps/sync-server/src/attachments-authz.invariant.test.ts` (invariants project): proves **INV-FILE-AUTHZ** for download — a principal without read on the linked entity is refused (SC-003).
- [ ] T035 [P] [US2] Extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (invariants project): proves **INV-WORKSPACE-ISOLATION** for download — workspace B requesting workspace A's attachment id gets not-found, no URL, no existence leak (Acc 4 / SC-002).
- [ ] T036 [P] [US2] Extend `packages/api-client/src/attachments.unit.test.ts` (unit project): `downloadUrl(attachmentId)` typed unwrap + not-available/forbidden error mapping (depends on contract shape from T040).

### Implementation for User Story 2

- [ ] T037 [US2] Add `downloadUrl(principal, attachmentId)` to `apps/sync-server/src/attachments-service.ts`: load the attachment in the principal's workspace only, require `status='ready'` (else distinct code), `assertCanReadTarget` on the linked entity, call `StoragePort.presignDownload` (single key, TTL, response filename + content type), write `download.issued` audit (depends on T027, T017).
- [ ] T038 [US2] Add `POST /v1/attachments/:id/download-url` to `apps/sync-server/src/routes-attachments.ts`: JSON-schema validates `:id`; `requirePrincipal`; non-`ready` → distinct machine-readable code, unreadable/cross-workspace → `NotFoundError`/`ForbiddenError`, store-down → storage-unavailable; `{ data, meta }` envelope, never 500 (depends on T037).
- [ ] T039 [US2] Confirm the `download-url` route is covered by the registration in `apps/sync-server/src/routes.ts` (same `routes-attachments` plugin — no new registration if already mounted) (depends on T038, T029).
- [ ] T040 [US2] Add `downloadUrl(attachmentId)` to `packages/api-client/src/attachments.ts` and the `DownloadUrl` DTO to `packages/api-client/src/types.ts` (typed unwrap + error mapping); export from `packages/api-client/src/index.ts` (depends on T038 for contract shape; satisfies T036).

**Checkpoint**: US1 + US2 both work independently — upload and download via short-lived single-object signed URLs, read-gated, workspace-isolated, audited.

---

## Phase 5: User Story 3 — List, view, and remove attachments on any entity (Priority: P2)

**Goal**: List `ready` attachments on any readable entity (deterministic order, excludes pending/removed); remove an attachment when authorized (uploader or admin/owner) — detach the edge, soft-delete the node, delete the stored object (idempotent even if bytes already gone), write a `removal` audit; and a durable reaper sweeps abandoned `pending` attachments.

**Independent Test**: Attach two files to a doc, list → both appear with metadata newest-first; remove one as the uploader → it disappears from the list, its object is deleted, an audit row is written; the sibling and its bytes remain; a non-owner member without elevated role cannot remove the other; the same content attached to a second entity is unaffected; an abandoned `pending` upload past TTL is absent from listings and reaped from storage.

### Tests for User Story 3 (write FIRST; ensure they FAIL before implementation)

- [ ] T041 [P] [US3] Service unit tests in `apps/sync-server/src/attachments-service.unit.test.ts` (extend, unit project): `list(principal, entityId)` returns only `ready` attachments in deterministic (newest-first) order, excluding pending/removed (FR-012); `remove(principal, attachmentId)` detaches the edge, soft-deletes the node, calls `deleteObject`, writes a `removal` audit, and succeeds even when `deleteObject` reports the object already missing (FR-013, edge case "Removal when bytes already gone").
- [ ] T042 [P] [US3] Reaper unit tests in `apps/sync-server/src/attachment-reaper.unit.test.ts` (unit project): a `pending` attachment older than the TTL is selected, its node soft-deleted and `deleteObject` called; a `ready` or fresh-`pending` attachment is left untouched (FR-017, SC-005).
- [ ] T043 [P] [US3] Endpoint + reaper integration tests in `apps/sync-server/src/attachments-routes.integration.test.ts` (extend, integration project): `GET /v1/nodes/:id/attachments` lists ready newest-first, excludes pending/removed (Acc 1); `DELETE /v1/attachments/:id` detaches+soft-deletes+deletes object+audits (Acc 2); removal when object already absent still succeeds (edge case); reaper run hides + reaps abandoned pending (SC-005). Skips without `TEST_DATABASE_URL`.
- [ ] T044 [P] [US3] Extend `apps/sync-server/src/attachments-authz.invariant.test.ts` (invariants project): proves **INV-FILE-AUTHZ** for removal — a non-owner member without elevated role cannot remove another member's attachment (Acc 3 / SC-003); uploader and admin/owner can.
- [ ] T045 [P] [US3] Extend `apps/sync-server/src/attachments.invariant.test.ts` (invariants project): proves **INV-ONE-EDGE-PER-ATTACHMENT** under removal — removing one attachment preserves sibling attachments and the identical bytes attached to a second entity (Acc 4 / US3 scenario 4); and that removal writes exactly one append-only audit entry without mutating prior history (FR-016, SC-006).
- [ ] T046 [P] [US3] Extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (invariants project): proves **INV-WORKSPACE-ISOLATION** for list + remove — workspace B cannot list or remove workspace A's attachments (SC-002).
- [ ] T047 [P] [US3] Extend `packages/api-client/src/attachments.unit.test.ts` (unit project): `listAttachments(entityId)` and `removeAttachment(attachmentId)` typed unwrap + forbidden/not-found mapping (depends on contract shape from T052).

### Implementation for User Story 3

- [ ] T048 [US3] Add `list(principal, entityId)` and `remove(principal, attachmentId)` to `apps/sync-server/src/attachments-service.ts`: list traverses `attached_to` (adjacency index) and returns only `ready` nodes newest-first, scoped to workspace + read-gated; remove checks `canModifyNode` (uploader-or-admin), removes the edge, soft-deletes the node, `StoragePort.deleteObject` (idempotent), writes a `removal` audit; both never 500 for foreseeable cases (depends on T027, T037).
- [ ] T049 [US3] Add `GET /v1/nodes/:id/attachments` (list) and `DELETE /v1/attachments/:id` (remove) to `apps/sync-server/src/routes-attachments.ts`: JSON-schema validates params; `requirePrincipal`; cross-workspace/unknown → not-found, non-owner remove → forbidden; `{ data, meta }` envelope, never 500 (depends on T048).
- [ ] T050 [US3] Implement the durable reaper in `apps/sync-server/src/attachment-reaper.ts`: query the `0005_attachments` partial index for `pending` attachments older than the upload TTL, soft-delete each node + `deleteObject` the partial bytes, in a bounded batch; export a `runReaperOnce` for tests and a `startReaper(intervalMs)` (FR-017, SC-005) (depends on T013, T027).
- [ ] T051 [US3] Start the reaper interval in `apps/sync-server/src/app.ts` (guarded — off in tests; cleared on server close to keep tests clean) (depends on T050, T030).
- [ ] T052 [US3] Add `listAttachments(entityId)` and `removeAttachment(attachmentId)` to `packages/api-client/src/attachments.ts` (typed unwrap + error mapping); export from `packages/api-client/src/index.ts` (depends on T049 for contract shape; satisfies T047).

**Checkpoint**: US1–US3 all work independently — full attachment lifecycle (upload → download → list → remove), ownership-gated removal, idempotent object delete, durable reaper for abandoned uploads, audited and workspace-isolated.

---

## Phase 6: User Story 4 — Upload from the web app (Priority: P2)

**Goal**: A web user drags/drops or picks a file on a node's detail view, sees upload progress, and on completion sees the attachment listed inline; failures render an inline banner (never a blank screen) with no half-uploaded entry; clicking opens/downloads; removing (when permitted) detaches it.

**Independent Test**: Open a task, drop a file → see a progress indicator → the attachment appears in the list on success; trigger an oversized upload → an inline error banner appears and no orphaned `ready` entry shows; click an attachment → it downloads; remove it → it disappears.

### Tests for User Story 4 (write FIRST; ensure they FAIL before implementation)

- [ ] T053 [P] [US4] Web component test `apps/web/src/components/attachment-uploader.unit.test.tsx` (unit project): a successful drop shows progress then the new attachment in the list; an oversized/disallowed-type upload renders an inline `ErrorBanner` and shows no orphaned `ready` entry (Acc 2 / SC-008).
- [ ] T054 [P] [US4] Web component test `apps/web/src/components/attachment-list.unit.test.tsx` (unit project): renders ready attachments (name/type/size/uploader/time) deterministically, a download click obtains a URL and opens it, a remove action (when permitted) removes the row, and a list/remove error renders a banner rather than blank-screening (Acc 3 / Art. IX).

### Implementation for User Story 4

- [ ] T055 [US4] Add `apps/web/src/hooks/use-attachments.ts`: TanStack Query hook over the `@novaflow/api-client` attachments module — list query, upload mutation (requestUpload → putBytes with `onProgress` → finalize) that invalidates the list, download-URL action, remove mutation; purge cache on workspace switch (mirror `use-nodes.ts`) (depends on T031, T040, T052).
- [ ] T056 [P] [US4] Add `apps/web/src/components/attachment-list.tsx`: lists ready attachments (name/type/size/uploader/time), download + remove (remove shown only when permitted by the client role — affordance only); honest empty state; `ErrorBanner` on failure, never blank (depends on T055).
- [ ] T057 [P] [US4] Add `apps/web/src/components/attachment-uploader.tsx`: drag-and-drop + file picker with a visible progress indicator, inline error banner on failure, and no half-uploaded entry on error (FR-019, SC-008) (depends on T055).
- [ ] T058 [US4] Mount the attachments section (uploader + list) on the node detail view in `apps/web/src/components/node-inspector.tsx` (reuse the existing `error-boundary.tsx`) (depends on T056, T057).

**Checkpoint**: US1–US4 work — end-to-end web upload/list/download/remove with progress and inline error handling, all client logic sourced from the shared `@novaflow/api-client`.

---

## Phase 7: User Story 5 — Upload from the mobile app (Priority: P3)

**Goal**: A mobile user picks a photo (camera/library) or document for a node and sees it in the attachment list on success; flaky-connection failures surface a retryable error with no orphaned `ready` entry; a permitted user can open it.

**Independent Test**: In the mobile app, pick a photo/document for a task, upload → it appears in the list with correct metadata; a forced failure surfaces a retryable error and leaves no orphan; a permitted user opens it via a download URL.

### Tests for User Story 5 (write FIRST; ensure they FAIL before implementation)

- [ ] T059 [P] [US5] Mobile picker/upload unit test `apps/mobile/src/attachments/attachment-picker.unit.test.ts` (unit project): a picked image/document drives the shared `@novaflow/api-client` upload flow; a flaky-upload failure surfaces a retryable error and leaves no orphaned `ready` entry (Acc 2). (Reuses the shared client — no duplicated upload logic.)

### Implementation for User Story 5

- [ ] T060 [US5] Add `apps/mobile/src/attachments/attachment-picker.ts`: camera/library/document pick → call the shared `@novaflow/api-client` upload flow (requestUpload → putBytes → finalize); surface a retryable error on failure (FR-020, FR-021) (depends on T031).
- [ ] T061 [US5] Add `apps/mobile/src/attachments/attachment-list.ts`: list attachments for a node and open a permitted one via a download URL, reusing `@novaflow/api-client` (depends on T040, T052).

**Checkpoint**: US1–US5 work — mobile attach (camera/library/document) + open, reusing the shared client; web and mobile share all upload/download/list logic (Art. X).

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Design artifacts, end-to-end validation, and the hard gate across all stories.

- [ ] T062 [P] [POLISH] Author/refresh the Phase 0/1 design artifacts referenced by plan.md: `specs/058-files-attachments/research.md` (S3 presign PUT-vs-POST, TTL/limit defaults, reaper scheduling, MinIO↔S3 parity, content-type allow-list), `specs/058-files-attachments/data-model.md` (attachment node props, `attached_to` edge, `StoragePort` interface, status state machine, audit actions, key scheme), `specs/058-files-attachments/quickstart.md` (presign → PUT → finalize → list → download → remove walkthrough with MinIO dev setup), and `specs/058-files-attachments/contracts/` JSON-schemas for the five routes + the `StoragePort` TS contract.
- [ ] T063 [POLISH] Run quickstart.md end-to-end against a live server + MinIO via the `run-app` skill: presign → direct-PUT → finalize → list → download → remove, plus an oversize-reject and an abandoned-pending reap (validates SC-001/SC-005/SC-007 on a real socket and a real object store).
- [ ] T064 [POLISH] Adversarial red-team pass (constitution Quality Gates — this epic touches authorization, idempotency, tenant isolation, and signed-URL capability safety): attempt signed-URL replay/repurpose, cross-workspace target/id probing, guest upload, non-owner removal, duplicate finalize, and declared/actual mismatch; record findings and confirm each is denied with a typed error, never a 500.
- [ ] T065 [POLISH] Run the full hard gate: `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration` + `invariants` projects; confirm DB-backed tests skip cleanly without `TEST_DATABASE_URL`, the S3 adapter test skips without `TEST_S3_ENDPOINT`, and all named invariants (INV-SIGNED-URL-SCOPED, INV-BYTES-NOT-IN-API, INV-ONE-EDGE-PER-ATTACHMENT, INV-FINALIZE-EXACTLY-ONCE, INV-WORKSPACE-ISOLATION, INV-FILE-AUTHZ) pass.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3, P1)**: Depends on Foundational. The MVP. No dependency on other stories.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational. Shares `attachments-service.ts`/`routes-attachments.ts` with US1 (serialize edits) but is independently testable; reuses the presign infra.
- **User Story 3 (Phase 5, P2)**: Depends on Foundational. Builds the list/remove/reaper atop the same service/routes; independently testable.
- **User Story 4 (Phase 6, P2)**: Depends on the US1–US3 endpoints existing (it consumes presign/finalize/download/list/remove via the shared client). Web-only files.
- **User Story 5 (Phase 7, P3)**: Depends on the shared `@novaflow/api-client` attachments module (T031, T040, T052). Mobile-only files.
- **Polish (Phase 8)**: T063/T064/T065 require the prior phases complete; T062 (docs) can begin earlier.

### User Story Dependencies

- **US1 (P1)**: Needs Foundational (StoragePort + adapters T004–T010, migration T013, permissions T016–T017, graph types T019). MVP — no other-story dependency.
- **US2 (P1)**: Needs Foundational + the US1 service/route scaffold (extends `attachments-service.ts`/`routes-attachments.ts`); reuses read-gating helpers from T017.
- **US3 (P2)**: Needs Foundational + the US1/US2 service/routes; reaper needs the T013 partial index; removal needs the ownership helper from T017.
- **US4 (P2)**: Needs the server endpoints (US1–US3) and the shared client methods (T031, T040, T052).
- **US5 (P3)**: Needs the shared client methods (T031, T040, T052) only.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation (US1: T020–T026; US2: T032–T036; US3: T041–T047; US4: T053–T054; US5: T059).
- Port → adapter → service → route → client → hook → UI ordering:
  - Foundational: T004 → (T005/T006/T008/T009) → T010; T013 → T014; T016 → T017.
  - US1: T027 → T028 → T029 → T030 → T031.
  - US2: T037 → T038 → T039 → T040.
  - US3: T048 → T049 → T050 → T051 → T052.
  - US4: T055 → (T056/T057) → T058.
  - US5: T060, T061 (after the shared client exists).

### Critical path

T001/T002 → T003 → T004 → T009/T010 → T013 → T016/T017 → (US1: T027→T028→T029→T030→T031) → (US2: T037→T038→T040) → (US3: T048→T049→T050→T051→T052) → (US4: T055→T057→T058) → T063 → T064 → T065.

## Parallel Opportunities

- **Setup**: T001 and T002 run in parallel (package skeleton vs dependency add); T003 joins them.
- **Foundational**: after T004, the key builder (T005), config (T006/T007), adapters (T008, T009), and the port invariant (T011) run largely in parallel; the migration (T013/T014/T015), permissions (T016/T017/T018), and graph types (T019) are independent tracks that parallel the storage-package track.
- **Across stories**: US1–US3 share `attachments-service.ts`, `routes-attachments.ts`, `routes.ts`, `app.ts`, `packages/api-client/src/attachments.ts`/`types.ts`/`index.ts`, and the shared invariant test files (`attachments-authz.invariant.test.ts`, `attachments.invariant.test.ts`, `api-tenant-scope.invariant.test.ts`, `idempotency.invariant.test.ts`) — serialize edits to these. US4 (web) and US5 (mobile) are disjoint file sets and run fully in parallel once the shared client (T031/T040/T052) lands.
- **Tests within a story**: T020–T026 (US1), T032–T036 (US2), T041–T047 (US3) are all `[P]` (different files), except where they extend the SAME shared invariant file across stories (those edits serialize).
- **UI**: T056 (`attachment-list.tsx`) and T057 (`attachment-uploader.tsx`) parallel after the hook (T055); T058 joins them.
- **Polish**: T062 (docs) parallels late implementation; T063/T064/T065 serialize at the end.

---

## Notes

- `[P]` = different files, no incomplete-task dependency. Shared files (`attachments-service.ts`, `routes-attachments.ts`, `routes.ts`, `app.ts`, `packages/api-client/src/attachments.ts`/`types.ts`/`index.ts`, and the cross-story invariant test files) are intentionally NOT marked `[P]` where two stories edit them — serialize those edits.
- The AWS S3 SDK is imported ONLY in `packages/storage/src/s3-adapter.ts` (Art. VII/X); Fastify handlers and domain code depend on `StoragePort`, never the SDK.
- File bytes never traverse the API process (FR-002, INV-BYTES-NOT-IN-API): the API mints signed URLs and tracks metadata only; clients PUT/GET directly against the object store.
- Durable state per the constitution: the reaper sweeps the durable `0005_attachments` partial index; no in-memory queue holds attachment lifecycle state.
- DB-backed tests (T015, T021, T033, T043) skip cleanly without `TEST_DATABASE_URL`; the S3 adapter test (T012) skips without `TEST_S3_ENDPOINT` — the suite never hard-depends on a running object store.
- This epic assumes dependency 041 (Identity & Access) has landed migration `0004_auth` and the server-resolved `Principal`; `0005_attachments` is sequenced after it.
- Commit after each task or logical group; stop at any user-story checkpoint to validate independently. US1 alone is a shippable MVP.
