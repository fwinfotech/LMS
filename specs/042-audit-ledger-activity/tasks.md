# Tasks: Audit Ledger Wiring, Activity Feed & Trust Page

**Feature Branch**: `042-audit-ledger-activity`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/042-audit-ledger-activity/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED. The NovaFlow constitution (Art. I, Development Workflow) mandates at least one
named safety-invariant test per feature, plus unit/integration coverage on the Vitest `unit` /
`integration` / `invariants` projects. Test tasks are included inline and are not optional here.

## Named Safety Invariants (this epic proves)

- **INV-1 — Atomic exactly-once audit**: every successful mutating operation appends *exactly one*
  chained audit entry; a rejected/failed mutation appends *none*; and a failed audit append rolls back
  its mutation (no committed mutation exists without its entry).
  → `apps/sync-server/src/audit-wiring.invariant.test.ts`
- **INV-2 — Linear tamper-evident chain**: under concurrent mutations in one workspace the chain stays
  strictly linear (no two entries share a `prev_hash`), `verify()` reports `ok: true` on an intact
  chain and the exact `brokenAt` seq on any forged row, and an UPDATE/DELETE on an `audit_log` row is
  rejected by the DB (append-only).
  → `apps/sync-server/src/audit-wiring.invariant.test.ts` + `packages/audit/src/redaction.unit.test.ts`
- **INV-3 — Cross-workspace isolation**: audit reads, the activity feed, verification and head-hash
  return data only for the principal's own workspace; a head-hash from workspace A never validates
  workspace B's chain.
  → `apps/sync-server/src/audit-routes.integration.test.ts` +
    `packages/activity/src/activity-projection.invariant.test.ts`

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1/US2/US3/US4); blank = setup/foundational/polish
- Every task names an EXACT NovaFlow file path.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the one new package and the design artifacts referenced by plan.md before any
implementation begins.

- [ ] T001 Create the `@novaflow/activity` package skeleton: `packages/activity/package.json`,
  `packages/activity/tsconfig.json`, `packages/activity/tsup.config.ts`, and an empty
  `packages/activity/src/index.ts` — mirror the build/exports shape of `packages/audit/package.json`
  and register it in the pnpm workspace.
- [ ] T002 [P] Author Phase-0/1 design docs that tasks reference: `specs/042-audit-ledger-activity/research.md`
  (atomicity strategy, hash-preserving redaction, seq-cursor design),
  `specs/042-audit-ledger-activity/data-model.md` (audit entry, activity item, chain head read models),
  and `specs/042-audit-ledger-activity/quickstart.md` (drive every mutation → `GET /v1/audit` → verify
  head-hash).
- [ ] T003 [P] Author OpenAPI contracts under `specs/042-audit-ledger-activity/contracts/`:
  `audit.openapi.yaml` (`GET /v1/audit`), `audit-verify.openapi.yaml` (`GET /v1/audit/verify`),
  `audit-head.openapi.yaml` (`GET /v1/audit/head`), `activity.openapi.yaml` (`GET /v1/activity`) — all
  in the `{ data, meta }` envelope with machine-readable error codes.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The transaction seam (FR-008 atomicity), the audit port, and the `audit:read` capability.
Everything below blocks ALL user stories — US1 cannot append atomically, and US2/US3/US4 cannot read or
authorize, until this phase is complete.

**⚠️ CRITICAL**: No user story work begins until Phase 2 is done.

- [ ] T004 Add `withTransaction(pool, fn)` (BEGIN/COMMIT/ROLLBACK, single `PoolClient` passed to `fn`)
  in `packages/database/src/tx.ts` and export it from `packages/database/src/index.ts`.
- [ ] T005 [P] Integration test for the transaction helper in
  `packages/database/src/tx.integration.test.ts`: commits on success, rolls back on thrown error, and
  runs all statements on one connection (skips cleanly when `TEST_DATABASE_URL` is unset).
- [ ] T006 Extend `AuditService.append` in `packages/audit/src/audit-service.ts` to accept an optional
  `PoolClient` executor: when supplied it appends inside the caller's transaction (advisory lock + INSERT
  on the passed client, no inner BEGIN/COMMIT); when absent it preserves the existing self-contained
  path. Export the executor-facing types from `packages/audit/src/index.ts`.
- [ ] T007 [P] Thread an optional `PoolClient` executor (default = pool) through every write method of
  `packages/graph-core/src/infrastructure/pg-node-repository.ts` so node create/update/delete can run
  inside a caller transaction without changing existing pool call sites.
- [ ] T008 [P] Thread the same optional `PoolClient` executor through
  `packages/graph-core/src/infrastructure/pg-edge-repository.ts` (edge create) preserving the existing
  pool path.
- [ ] T009 Thread the same optional `PoolClient` executor through the CRDT op-log/restore write path
  (`PgOpLogStore`) used by the doc-op-commit and doc-restore handlers — locate via
  `packages/temporal/src/temporal-service.ts` and its backing store import; extend the store so a commit
  and its audit append share one transaction.
- [ ] T010 Define the `AuditPort` interface and `AuditServiceAdapter` (wraps `@novaflow/audit`,
  exposes a txn-scoped `append(client, input)` plus `list`/`verify`/`head`) in
  `apps/sync-server/src/audit-port.ts`.
- [ ] T011 Add the `'audit:read'` Action to the permissions matrix and map it to `org_admin`+ in
  `packages/permissions/src/roles.ts`; extend the gating test in
  `packages/permissions/src/roles.unit.test.ts` (member denied, admin allowed).
- [ ] T012 Construct the `AuditPort`/`AuditServiceAdapter` in `apps/sync-server/src/app.ts` and make it
  available to handlers (no routes registered yet — that happens per-story).
- [ ] T013 [P] (Optional perf) Add composite index `audit_log (workspace_id, action, actor_id, seq)` as
  a new migration step in `packages/database/src/migrations.ts` so filtered reads (FR-010) stay on an
  index rather than a scan.

**Checkpoint**: Transaction seam + audit port + `audit:read` exist; user stories can begin.

---

## Phase 3: User Story 1 — Every mutation is recorded in the tamper-evident ledger (Priority: P1) 🎯 MVP

**Goal**: Wire `append()` atomically into every mutating handler so every successful mutation produces
exactly one chained entry and no rejected mutation produces any (FR-001..FR-008).

**Independent Test**: Drive node create/update/delete, edge create, doc op commit, and doc restore;
confirm exactly one audit entry per success, each linked via `prev_hash`, the chain verifies clean, and
a rejected mutation appends nothing.

### Tests for User Story 1 (write first; must FAIL before implementation) ⚠️

- [ ] T014 [P] [US1] Safety-invariant test (INV-1 + INV-2) in
  `apps/sync-server/src/audit-wiring.invariant.test.ts`: exactly one entry per successful mutation
  across all six routes; zero entries on rejected (authz/validation) mutations; failed append rolls back
  the mutation; concurrent appends in one workspace stay linear and `verify()` → `ok: true`; UPDATE/
  DELETE on an `audit_log` row raises `restrict_violation`; an idempotent retried create yields one node
  AND one audit entry (Art. VI).

### Implementation for User Story 1

- [ ] T015 [US1] Wrap the node create handler in `apps/sync-server/src/routes.ts` with
  `withTransaction`, calling the node repo write and `auditPort.append(client, { action: 'node.created',
  actor: principal, target, payload: summary })` in the same transaction.
- [ ] T016 [US1] Wrap the node update handler in `apps/sync-server/src/routes.ts` (action
  `node.updated`) in the same transaction with its append.
- [ ] T017 [US1] Wrap the node delete handler in `apps/sync-server/src/routes.ts` (action
  `node.deleted`) in the same transaction with its append.
- [ ] T018 [US1] Wrap the edge create handler in `apps/sync-server/src/routes.ts` (action
  `edge.created`) in the same transaction with its append.
- [ ] T019 [US1] Wrap the CRDT doc op-commit handler in `apps/sync-server/src/routes.ts` (action
  `doc.op.committed`, target = docId, payload carries the version) in the same transaction with its
  append.
- [ ] T020 [US1] Wrap the CRDT doc restore handler in `apps/sync-server/src/routes.ts` (action
  `doc.restored`) in the same transaction with its append (restore stays a new op — Art. V).
- [ ] T021 [US1] Add a bounded payload-summary builder used by all handlers above (small change summary,
  not unbounded content — FR-021) in `apps/sync-server/src/routes.ts` (or a local helper module imported
  by it); ensure the recorded actor is the server-resolved principal, never a client value (FR-004).

**Checkpoint**: The ledger is real — every mutation is recorded atomically; US1 is independently testable.

---

## Phase 4: User Story 2 — Read the audit ledger via API and an audit viewer (Priority: P2)

**Goal**: `GET /v1/audit` (workspace-scoped, role-gated, filtered, cursor-paginated) plus an audit
viewer UI (FR-009..FR-013).

**Independent Test**: Seed entries across actors/actions/workspaces; `GET /v1/audit` returns only the
caller's workspace in `{ data, meta }`, honors filters + pagination, denies non-admins with a
machine-readable code, and the viewer renders rows with working filters and an error banner on failure.

### Tests for User Story 2 (write first; must FAIL before implementation) ⚠️

- [ ] T022 [P] [US2] Integration test (INV-3) in `apps/sync-server/src/audit-routes.integration.test.ts`:
  `{ data, meta }` envelope in seq order; actor/action/target/from/to filters; cursor pagination with
  next cursor in `meta`; cross-workspace isolation (B never visible from A); non-admin → machine-readable
  authz error, never 500; tampered/garbage cursor → precise error, never 500; empty workspace → empty
  list with valid envelope.
- [ ] T023 [P] [US2] Component test in `apps/web/src/components/audit-viewer.unit.test.tsx`: renders
  rows, re-queries on filter change, shows an error banner (not a blank screen) on request failure.

### Implementation for User Story 2

- [ ] T024 [P] [US2] Implement `GET /v1/audit` in `apps/sync-server/src/audit-routes.ts`: validate
  filter/cursor query params (boundary validation, Art. X), `policy.assertCan(..., 'audit:read')`, call
  `auditPort.list` scoped to the principal's `workspaceId`, return `{ data, meta }` with the next
  seq-cursor in `meta`.
- [ ] T025 [US2] Register the audit routes in `apps/sync-server/src/app.ts`.
- [ ] T026 [P] [US2] Extend `packages/api-client/src/client.ts` with `listAudit(filters, cursor)` and
  add `AuditEntry` / `AuditPage` types in `packages/api-client/src/types.ts`; extend
  `packages/api-client/src/client.unit.test.ts` for typed `.data` unwrap + cursor handling.
- [ ] T027 [P] [US2] Add the audit-read TanStack Query hooks in `apps/web/src/hooks/use-audit.ts`
  (paged list with cursor; purges on workspace switch — Art. II).
- [ ] T028 [US2] Build the audit viewer in `apps/web/src/components/audit-viewer.tsx`: ledger table
  (actor, action, target, timestamp, payload summary), actor/action/target/time filters, cursor paging,
  and an error banner on failure (reuse `apps/web/src/components/status.tsx` /
  `apps/web/src/components/error-boundary.tsx`).
- [ ] T029 [US2] Add the role-gated Audit nav route in `apps/web/src/components/app-shell.tsx` (shown
  only to `audit:read` roles).

**Checkpoint**: Admins can read and browse the ledger; US1 + US2 both work independently.

---

## Phase 5: User Story 3 — Workspace activity feed deep-linking into time-travel (Priority: P3)

**Goal**: A member-facing feed merging the audit trail with CRDT op/version history into one
reverse-chronological stream, document items deep-linking into time-travel (FR-014..FR-016, FR-023).

**Independent Test**: With audit entries and CRDT ops for a doc, the feed shows a unified time-ordered
stream of plain-language items; clicking a doc edit navigates to the time-travel view at that version;
no workspace-B activity appears; a removed/pseudonymized actor renders a placeholder.

### Tests for User Story 3 (write first; must FAIL before implementation) ⚠️

- [ ] T030 [P] [US3] Projection invariant test (INV-3) in
  `packages/activity/src/activity-projection.invariant.test.ts`: merged reverse-chronological order over
  audit + CRDT inputs; tenant-safe (no cross-workspace input leaks through); missing-version item
  degrades to a history-view target rather than throwing.
- [ ] T031 [P] [US3] Unit test in `packages/activity/src/describe.unit.test.ts`: actor/action/target →
  human-readable string; removed/pseudonymized actor renders a placeholder label (FR-023).
- [ ] T032 [P] [US3] Integration test in `apps/sync-server/src/activity-routes.integration.test.ts`:
  merged stream order, deep-link target shape, tenant scope, incremental cursor paging.
- [ ] T033 [P] [US3] Component test in `apps/web/src/components/activity-feed.unit.test.tsx`: stream
  order, document deep-link href (`/history?doc=&version=`), placeholder actor, error banner.

### Implementation for User Story 3

- [ ] T034 [P] [US3] Implement `mergeActivity(auditRecords, crdtOps)` →
  reverse-chronological `ActivityItem[]` in `packages/activity/src/activity-projection.ts`
  (framework-agnostic — no React/Fastify import, Art. X).
- [ ] T035 [P] [US3] Implement the plain-language description + deep-link-target builder in
  `packages/activity/src/describe.ts` (placeholder for removed/pseudonymized actor) and export both
  modules from `packages/activity/src/index.ts`.
- [ ] T036 [US3] Implement `GET /v1/activity` in `apps/sync-server/src/activity-routes.ts`: read the
  workspace's audit records (`auditPort.list`) + CRDT ops (via `@novaflow/temporal` op log), call
  `mergeActivity`, return `{ data, meta }` with an incremental cursor; require only `node:read`
  (workspace-internal); register it in `apps/sync-server/src/app.ts`.
- [ ] T037 [P] [US3] Extend `packages/api-client/src/client.ts` with `listActivity(cursor)` and add the
  `ActivityItem` type in `packages/api-client/src/types.ts`.
- [ ] T038 [P] [US3] Add the infinite-query feed hook in `apps/web/src/hooks/use-activity.ts` (loads
  older items without refetching the whole history — FR-016; purges on workspace switch).
- [ ] T039 [US3] Build the activity feed in `apps/web/src/components/activity-feed.tsx`: merged stream,
  document items deep-link to `/history?doc=&version=`, placeholder actor, error banner.
- [ ] T040 [US3] Extend `apps/web/src/components/time-travel.tsx` to accept `?doc=&version=` query
  params and land on that doc/version (degrade to the doc history view with a banner when the version is
  unresolvable — edge case).
- [ ] T041 [US3] Add the Activity nav route (all members) in `apps/web/src/components/app-shell.tsx`.

**Checkpoint**: The everyday feed works and deep-links into time-travel; US1–US3 independent.

---

## Phase 6: User Story 4 — Trust/status page with independently verifiable head-hash (Priority: P4)

**Goal**: `GET /v1/audit/verify` and `GET /v1/audit/head` plus a Lens-D trust page exposing the
deterministic head-hash, entry count, and verification result (FR-017..FR-020).

**Independent Test**: A clean chain shows head-hash + count + green "verified"; a forged row makes
verify report `ok: false` with the broken seq and the page reflects failure; re-deriving the chain from
an exported list reproduces the published head-hash; an unauthorized caller gets a machine-readable
error, never a 500.

### Tests for User Story 4 (write first; must FAIL before implementation) ⚠️

- [ ] T042 [P] [US4] Integration test in `apps/sync-server/src/trust-routes.integration.test.ts`:
  `/head` returns head-hash + entry count; `/verify` → `{ ok: true }` on a clean chain and
  `{ ok: false, brokenAt: N }` after injecting a forged row; cross-workspace isolation (A's head never
  validates B); unauthorized caller → machine-readable error, never 500; empty workspace → trivially
  verified empty chain.
- [ ] T043 [P] [US4] Unit test in `packages/audit/src/redaction.unit.test.ts` (INV-2): hash-preserving
  payload/actor redaction leaves `verify()` → `ok: true` (Art. V + Art. VIII coexistence).
- [ ] T044 [P] [US4] Component test in `apps/web/src/components/trust-page.unit.test.tsx`: verified
  state, failed state ("verification failed at entry N"), and authz error banner.

### Implementation for User Story 4

- [ ] T045 [P] [US4] Implement the hash-preserving redaction helper in
  `packages/audit/src/redaction.ts` and export it from `packages/audit/src/index.ts` (FR-021).
- [ ] T046 [US4] Implement `GET /v1/audit/verify` and `GET /v1/audit/head` in
  `apps/sync-server/src/audit-routes.ts`: `policy.assertCan(..., 'audit:read')`, workspace-scoped
  `verify()` (capped, with a "verified through seq N" partial result for large chains) and head-hash +
  entry count; ensure both are registered in `apps/sync-server/src/app.ts`.
- [ ] T047 [P] [US4] Extend `packages/api-client/src/client.ts` with `verifyAudit()` and `auditHead()`
  and add `ChainHead` / `VerifyResult` types in `packages/api-client/src/types.ts`.
- [ ] T048 [US4] Add the verify/head TanStack Query hooks in `apps/web/src/hooks/use-audit.ts`.
- [ ] T049 [US4] Build the trust page in `apps/web/src/components/trust-page.tsx`: head-hash, entry
  count, verify button → ok/`brokenAt` status, "no entries yet" empty state, authz error banner.
- [ ] T050 [US4] Add the role-gated Trust nav route in `apps/web/src/components/app-shell.tsx`.

**Checkpoint**: All four stories independently functional; the chain is externally attestable.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story hardening, docs, and end-to-end validation.

- [ ] T051 [P] Verify all four audit/activity/trust web surfaces render a banner/boundary (never a blank
  screen) on every error path and that a 401 triggers exactly one refresh+retry (Art. IX) —
  exercised across `apps/web/src/components/audit-viewer.unit.test.tsx`,
  `apps/web/src/components/activity-feed.unit.test.tsx`, and
  `apps/web/src/components/trust-page.unit.test.tsx`.
- [ ] T052 [P] (Optional, downstream) Wire the shared `@novaflow/api-client` + `@novaflow/activity` feed
  into `apps/mobile/` so the activity feed is available cross-platform (Art. X reuse).
- [ ] T053 Run `specs/042-audit-ledger-activity/quickstart.md` end-to-end against the running
  sync-server (drive every mutation → `GET /v1/audit` → re-derive and match the published head-hash) and
  run the full gate: `pnpm turbo run typecheck lint build` + Vitest `unit` + `integration` +
  `invariants`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories (no atomic append, read, or
  authz exists until done).
- **User Stories (Phases 3–6)**: All depend on Foundational. US1 (P1) is the MVP and the trail every
  other story projects; US2/US3/US4 each read or attest that trail.
- **Polish (Phase 7)**: Depends on all targeted user stories being complete.

### User Story Dependencies

- **US1 (P1)**: Depends only on Foundational. Delivers the ledger — the data source for US2/US3/US4.
- **US2 (P2)**: Depends on Foundational; best demoed with US1 data but its read path + UI are
  independently testable against seeded entries.
- **US3 (P3)**: Depends on Foundational; reuses `auditPort.list` (built in US2's port) + CRDT history.
  Independently testable against seeded audit + CRDT inputs.
- **US4 (P4)**: Depends on Foundational; reuses `auditPort.verify/head`. Independently testable against
  a seeded/forged chain.

### Within Each User Story

- Tests are written first and must FAIL before implementation (constitution: invariant-first).
- Packages (activity projection, api-client, redaction) before routes; routes before the web hooks/UI
  that consume them.
- Story complete and independently green before moving to the next priority.

### Critical Path

T001 → T004 → T006 → (T007 / T008 / T009) → T010 → T012 → T014 → T015..T021 (US1) →
T024/T025 (US2 API) → T036 (US3 API) → T046 (US4 API) → T053 (gate).

---

## Parallel Opportunities

- **Setup**: T002 and T003 run in parallel with each other (and alongside T001's package edits once the
  dir exists).
- **Foundational**: T005, T007, T008, and T013 are `[P]` (distinct files) and can run together; T006
  must precede T010, and T010/T011 precede T012.
- **US1**: the invariant test T014 is `[P]` and authored first; the six handler wires T015–T020 touch
  the same `routes.ts` so they are sequential, not parallel.
- **US2**: T022/T023 (tests) are `[P]`; T024 (route), T026 (api-client), T027 (hook) are `[P]` across
  packages; T028/T029 (UI) follow.
- **US3**: T030–T033 (tests) all `[P]`; T034/T035 (activity package) `[P]`; T037 (api-client) and T038
  (hook) `[P]`; the route T036 depends on the activity package.
- **US4**: T042–T044 (tests) all `[P]`; T045 (redaction) and T047 (api-client) `[P]`; the route T046
  depends on T045.
- **Cross-story**: once Foundational completes, US1, US2, US3, US4 can be staffed in parallel by
  different developers — each owns distinct route/UI files (`audit-routes.ts`, `activity-routes.ts`,
  trust handlers, and separate web components).

---

## Notes

- `[P]` = different files, no dependencies.
- `[US#]` maps each task to a user story for traceability.
- Reused as-is (not re-implemented): the ledger (`packages/audit/src/audit-service.ts`,
  `computeHash`, `verify`), the append-only DB triggers, and the time-travel engine
  (`packages/temporal`). This epic adds wiring, read endpoints, the projection, and UI.
- DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset (constitution gate).
- Append-only and authorization are adversarial-review slices — invariant suites alone are not
  sufficient sign-off (constitution: adversarial review on risky slices).
