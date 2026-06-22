# Tasks: Realtime-lite — Presence Heartbeat & Durable Conflict Inbox

**Feature Branch**: `052-presence-conflict-inbox`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/052-presence-conflict-inbox/`

**Prerequisites**: plan.md (required), spec.md (required for user stories). research.md / data-model.md / quickstart.md / contracts/ are Phase 0/1 artifacts the plan enumerates; tasks below are derived from spec.md (US1/US2, FR-001..FR-020, SC-001..SC-009) and plan.md (Project Structure, Constitution Check).

**Tests**: REQUIRED. This project's constitution (Principle I + Quality Gates) mandates at least one named safety-invariant test per feature, plus unit/integration coverage across the Vitest `unit` / `integration` / `invariants` projects. Test tasks are first-class below and carry real file paths.

## Safety invariants proven by this epic

This feature proves the following named safety invariants (each has a dedicated `*.invariant.test.ts`):

- **INV-PRESENCE-NOT-IN-GRAPH** — the `viewing` presence is never reachable from any impact / dependency / time-travel / history traversal (guaranteed by construction: presence lives in a dedicated `presence` table, not `edges`). Proven in `apps/sync-server/src/presence.invariant.test.ts`.
- **INV-CONFLICT-DEDUP** — at most one **open** conflict card exists per `(workspace_id, node_id, field)`, even under concurrent detect (backed by the partial unique index). Proven in `packages/conflicts/src/conflict-cards.invariant.test.ts` (port-level) and `apps/sync-server/src/conflict-resolve.invariant.test.ts` (end-to-end).
- **INV-RESOLVE-ONCE** — every resolve produces exactly one `conflict.resolved` audit entry; re-resolve and two near-simultaneous resolves yield exactly one winner and exactly one audit row (conditional `UPDATE ... WHERE status='open'`). Proven in `apps/sync-server/src/conflict-resolve.invariant.test.ts`.
- **INV-WORKSPACE-ISOLATION** — no conflict card or presence record from another workspace is ever listable, readable, queryable, or resolvable across instances (server-resolved `workspaceId` only). Proven in `apps/sync-server/src/conflict-routes.integration.test.ts` + `apps/sync-server/src/presence.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on another incomplete task)
- **[Story]**: Which user story this task serves (US1 = durable conflict inbox P1; US2 = presence heartbeat P2; FND = foundational/shared; SETUP; POLISH)
- Every task names an exact NovaFlow file path under `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the two new workspace packages the plan introduces so both stories can build against them. No domain logic yet.

- [ ] T001 [P] [SETUP] Scaffold the new `@novaflow/presence` package: create `packages/presence/package.json`, `packages/presence/tsconfig.json`, `packages/presence/tsup.config.ts`, and empty `packages/presence/src/index.ts` (mirror the build/export config of an existing leaf package such as `packages/conflicts`). Framework-agnostic, no `pg`/`react` deps.
- [ ] T002 [P] [SETUP] Scaffold the new `@novaflow/conflicts-pg` infra package: create `packages/conflicts-pg/package.json` (depends on `@novaflow/conflicts`, `pg`, `@novaflow/database`), `packages/conflicts-pg/tsconfig.json`, `packages/conflicts-pg/tsup.config.ts`, and empty `packages/conflicts-pg/src/index.ts`. Keeps `pg` out of the browser-safe `@novaflow/conflicts`.
- [ ] T003 [SETUP] Wire both new packages into the workspace: confirm `pnpm-workspace.yaml` globs cover `packages/presence` and `packages/conflicts-pg`, run `pnpm install` to register them, and verify `pnpm turbo run build` resolves the new packages (depends on T001, T002).

**Checkpoint**: New package skeletons build and are resolvable workspace dependencies.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, permission Actions, and edge-type recognition that BOTH user stories depend on. No user story endpoint can ship until this phase is complete.

**⚠️ CRITICAL**: No US1 or US2 work begins until this phase is done.

- [ ] T004 [FND] Add migration `0004_presence_conflict` to `packages/database/src/migrations.ts`: create table `conflict_cards` (`id uuid PK`, `workspace_id uuid NOT NULL`, `node_id uuid NOT NULL`, `field text NOT NULL`, `candidates jsonb NOT NULL`, `owner text NOT NULL`, `status text NOT NULL`, `created timestamptz NOT NULL DEFAULT now()`, `resolution jsonb`) with partial unique index `conflict_cards_open_key ON (workspace_id, node_id, field) WHERE status = 'open'` (FR-006) and index `(workspace_id, status, created)` (FR-003); create table `presence` (`workspace_id uuid NOT NULL`, `node_id uuid NOT NULL`, `account_id uuid NOT NULL`, `last_seen timestamptz NOT NULL`, PK `(workspace_id, node_id, account_id)`) with index `(node_id, last_seen)` (FR-015/FR-019). Neither table is append-only-trigger protected (mutable operational state).
- [ ] T005 [FND] Add an integration test for the migration in `packages/database/src/migrations.integration.test.ts` (extend if present, else new): asserts both tables + the partial-unique index + secondary indexes exist after `runMigrations`, and that a second `open` row on the same `(workspace_id, node_id, field)` is rejected by the DB. Skips when `TEST_DATABASE_URL` is unset (depends on T004).
- [ ] T006 [P] [FND] Add Actions `conflict:read` and `conflict:resolve` to `Action` and `MIN_ROLE` (member+) in `packages/permissions/src/roles.ts`; export them via `packages/permissions/src/index.ts` if individual actions are re-exported.
- [ ] T007 [P] [FND] Extend `packages/permissions/src/roles.unit.test.ts`: assert `conflict:read`/`conflict:resolve` are denied for guest and allowed for member/admin/owner (unit project).
- [ ] T008 [P] [FND] Register `viewing` in `packages/graph-core/src/domain/edge-types.ts` as a recognized, **non-dependency, non-system-durable** edge type (recognition only — it is NOT added to `SYSTEM_EDGE_TYPES` and must not participate in dependency/impact traversal). Add an inline assertion or extend the existing edge-types unit test to confirm `viewing` is excluded from `SYSTEM_EDGE_TYPES`/dependency set.

**Checkpoint**: DB schema, permission Actions, and edge-type recognition exist. US1 and US2 can now proceed in parallel.

---

## Phase 3: User Story 1 — Durable conflict inbox feeds the resolve UI (Priority: P1) 🎯 MVP

**Goal**: Conflicts raised by the merge engine become durable, survive restart, are listable (status-filtered, workspace-scoped) over HTTP, and are resolvable (`mine`/`theirs`/`merge`) with exactly one audit entry — feeding the already-built resolve UI.

**Independent Test**: Force a scalar conflict on a node, restart the server, `GET /v1/conflicts`, confirm the card persists with both candidate values + owner; `POST /v1/conflicts/:id/resolve`, confirm status flips to `resolved`, one `conflict.resolved` audit entry is written, and an open-filter no longer returns it.

### Tests for User Story 1 (write FIRST; ensure they FAIL before implementation)

- [ ] T009 [P] [US1] Port-level unit tests in `packages/conflicts/src/conflict-store.unit.test.ts` (unit project): `upsertOpen` dedupes to one open card per (workspace, node, field) and merges new candidates (FR-006); `listByWorkspace(status)` filters `open`/`resolved`/`all` (FR-003); `resolveIfOpen` flips only when open and is a no-op when already resolved (FR-005). Run against the in-memory adapter.
- [ ] T010 [P] [US1] Extend invariant test `packages/conflicts/src/conflict-cards.invariant.test.ts` to assert **INV-CONFLICT-DEDUP** and exactly-one-audit via the `ConflictStore` port (not Map internals): repeated detect on same node+field ⇒ one open card; one resolve ⇒ one audit emit (invariants project).
- [ ] T011 [P] [US1] Pg adapter integration tests in `packages/conflicts-pg/src/pg-conflict-store.integration.test.ts` (integration project): durability across a fresh store/connection (restart proxy), partial-unique dedup under concurrent `upsertOpen`, conditional resolve race (exactly one winner), and workspace scoping. Skips without `TEST_DATABASE_URL`.
- [ ] T012 [P] [US1] Endpoint integration tests in `apps/sync-server/src/conflict-routes.integration.test.ts` (integration project): list + status filter (Acc 1,4); restart-durability (Acc 2 / SC-002); resolve flips status + records resolver/choice/value/timestamp (Acc 3); dedup keeps one card (Acc 7 / SC-003); cross-workspace list AND resolve return machine-readable not-found/forbidden, never 500 (Acc 5,6 / SC-005/SC-009); empty inbox returns success envelope, not error (edge case).
- [ ] T013 [P] [US1] End-to-end invariant test `apps/sync-server/src/conflict-resolve.invariant.test.ts` (invariants project): proves **INV-RESOLVE-ONCE** — one `conflict.resolved` audit entry per resolve; re-resolve adds zero audit rows and returns the existing resolution (FR-005/SC-004); two near-simultaneous resolves of one open card ⇒ exactly one winner, one audit row (edge case "two near-simultaneous resolves"); `merge` value outside candidate set is recorded verbatim and audited (edge case).
- [ ] T014 [P] [US1] Extend `packages/api-client/src/client.unit.test.ts`: typed `.data` unwrap and `{ error: { code } }` mapping for `listConflicts(status)` and `resolveConflict(id, choice, value)` (unit project).
- [ ] T015 [P] [US1] Web component test `apps/web/src/components/conflict-card.unit.test.tsx` (extend/new, unit project): the live inbox renders real cards fed by the hook, the resolve action calls the endpoint, the empty state renders an honest empty (not a stub), and a list/resolve error renders an `ErrorBanner` rather than blank-screening (Art. IX).

### Implementation for User Story 1

- [ ] T016 [US1] Define the `ConflictStore` port in `packages/conflicts/src/conflict-store.ts`: `upsertOpen(card)`, `listByWorkspace(workspaceId, status)`, `getInWorkspace(workspaceId, id)`, `resolveIfOpen(workspaceId, id, resolution)`. Reuses the existing `ConflictCard`/`Candidate`/`Resolution` shapes from `packages/conflicts/src/conflict.ts` verbatim.
- [ ] T017 [P] [US1] Implement the Map-backed `InMemoryConflictStore` in `packages/conflicts/src/in-memory-conflict-store.ts` (preserves current default behavior; satisfies T009) (depends on T016).
- [ ] T018 [US1] Refactor `packages/conflicts/src/conflict-service.ts` to depend on a `ConflictStore` (default `InMemoryConflictStore`) instead of bare `Map`s; detect/resolve domain logic and the LWW path stay unchanged; resolve emits exactly one `conflict.resolved` through the existing `AuditPort` (depends on T016, T017).
- [ ] T019 [US1] Export `ConflictStore`, `InMemoryConflictStore` (and any new resolve/list types) from `packages/conflicts/src/index.ts` (depends on T016, T017).
- [ ] T020 [US1] Implement `PgConflictStore` in `packages/conflicts-pg/src/pg-conflict-store.ts` over `conflict_cards`: `upsertOpen` uses the partial-unique index (insert-or-merge candidates on conflict), `resolveIfOpen` is a conditional `UPDATE ... WHERE status='open'` returning the affected row (deterministic winner — INV-RESOLVE-ONCE), every query filters by `workspace_id` (depends on T004, T016); export it from `packages/conflicts-pg/src/index.ts`.
- [ ] T021 [US1] Add `GET /v1/conflicts` (status filter, workspace-scoped via server principal) and `POST /v1/conflicts/:id/resolve` (idempotent, audited, `Idempotency-Key`-aware) in new `apps/sync-server/src/conflict-routes.ts`: Fastify JSON-schema validates query/params/body; calls `policy.assertCan(policyPrincipal(p), 'conflict:read' | 'conflict:resolve')`; cross-workspace or unknown id ⇒ `NotFoundError`/`ForbiddenError`; bad status filter ⇒ machine-readable code (never 500); all responses use the `{ data, meta }` envelope (depends on T018, T020).
- [ ] T022 [US1] Register conflict routes and construct the `ConflictService` over `PgConflictStore` in `apps/sync-server/src/routes.ts` + `apps/sync-server/src/app.ts` (build `PgConflictStore` from the pg pool; pass the existing `AuditPort`) (depends on T020, T021).
- [ ] T023 [P] [US1] Add `listConflicts(status)` and `resolveConflict(id, choice, value)` to `packages/api-client/src/client.ts` and the `ConflictCard`/`Resolution` DTOs + `ResolveChoice` to `packages/api-client/src/types.ts` (typed unwrap, error mapping, 401 refresh+retry via existing auth path) (depends on T021 for contract shape; testable against T014).
- [ ] T024 [P] [US1] Add `apps/web/src/hooks/use-conflicts.ts`: TanStack Query hook to list open cards + a resolve mutation that invalidates the inbox cache; purge cache on workspace switch (mirror `use-nodes`) (depends on T023).
- [ ] T025 [US1] Replace the stub `ConflictInbox` in `apps/web/src/components/conflict-card.tsx` with a live, data-fed inbox using `use-conflicts.ts`; the `ConflictCard` presentation component stays as-is; render an honest empty state and an `ErrorBanner` on failure (no blank-screen) (depends on T024).

**Checkpoint**: US1 is fully functional and independently testable — durable conflict inbox + resolve, audited, workspace-isolated, restart-proof, wired to the real UI.

---

## Phase 4: User Story 2 — Lightweight presence via REST heartbeat (Priority: P2)

**Goal**: A client posts heartbeats for a node it is viewing; co-viewers are queryable with identity + last-seen; presence expires against the server clock, refreshes in place (one row per member+node), clears on explicit leave, is rate-limited, workspace-isolated, and never enters any graph traversal.

**Independent Test**: From two clients post heartbeats for the same node, query presence, confirm both viewers listed; stop one client, advance past the expiry window, re-query, confirm the stale viewer dropped off — judged against the server clock, with no conflict feature present.

### Tests for User Story 2 (write FIRST; ensure they FAIL before implementation)

- [ ] T026 [P] [US2] Pure-logic unit tests in `packages/presence/src/presence.unit.test.ts` (unit project): `isExpired(lastSeen, now, windowMs)` boundary cases judged against a passed-in (server) clock only — a client-supplied future `lastSeen` cannot keep a viewer present (clock-skew edge case); `selectActive()` filters expired viewers.
- [ ] T027 [P] [US2] Pg adapter integration tests in `packages/presence/src/pg-presence-store.integration.test.ts` (integration project): heartbeat UPSERT yields exactly one row per member+node (FR-015/SC-007), expiry predicate excludes stale rows, `leave` removes immediately (FR-016), `sweep(now)` deletes only expired rows and keeps the store bounded (FR-019), all scoped by `workspace_id`. Skips without `TEST_DATABASE_URL`.
- [ ] T028 [P] [US2] Endpoint integration tests in `apps/sync-server/src/presence-routes.integration.test.ts` (integration project): heartbeat creates/refreshes (Acc 1,4); two viewers both listed (Acc 2 / SC-006); stale viewer drops after expiry on the server clock (Acc 3 / SC-006); leave clears immediately (Acc 7); heartbeat to unreadable/missing node ⇒ machine-readable code, no presence, never 500 (Acc 6 / FR-017 / SC-009); empty viewer list returns success envelope (edge case); rate-limit rejects a heartbeat flood (FR-020, edge case).
- [ ] T029 [P] [US2] Invariant test `apps/sync-server/src/presence.invariant.test.ts` (invariants project): proves **INV-PRESENCE-NOT-IN-GRAPH** — after heartbeats, a `viewing` relationship NEVER appears in `GET /v1/nodes/:id/impact`, dependency traversal, or any time-travel/history surface; also asserts **INV-WORKSPACE-ISOLATION** for presence (workspace B never sees workspace A's viewers) and that expired presence is never returned and does not grow unbounded.
- [ ] T030 [P] [US2] Extend `packages/api-client/src/client.unit.test.ts`: typed unwrap + error mapping for `heartbeat(nodeId)`, `getPresence(nodeId)`, `leavePresence(nodeId)` (unit project).
- [ ] T031 [P] [US2] Web component test `apps/web/src/components/presence-bar.unit.test.tsx` (unit project): lists current viewers, drops expired viewers on refetch, renders an empty state, never blank-screens on a presence error.

### Implementation for User Story 2

- [ ] T032 [P] [US2] Define `ViewingPresence` type + pure helpers `isExpired(lastSeen, now, windowMs)` / `selectActive(rows, now, windowMs)` in `packages/presence/src/presence.ts` (server-clock-only; satisfies T026).
- [ ] T033 [US2] Define the `PresenceStore` port in `packages/presence/src/presence-store.ts`: `heartbeat(workspaceId, nodeId, accountId, now)` (UPSERT), `listActive(workspaceId, nodeId, now, windowMs)`, `leave(workspaceId, nodeId, accountId)`, `sweep(now, windowMs)` (depends on T032).
- [ ] T034 [US2] Implement `PgPresenceStore` in `packages/presence/src/pg-presence-store.ts` over the `presence` table: PK UPSERT for refresh-in-place (FR-015), expiry predicate on `last_seen` vs server `now` for `listActive`, immediate delete for `leave`, bounded `DELETE` for `sweep` (FR-019); every statement filters `workspace_id`. Export the port, helpers, and adapter from `packages/presence/src/index.ts` (depends on T004, T033).
- [ ] T035 [P] [US2] Implement a per-principal heartbeat rate limiter in `apps/sync-server/src/presence-rate-limit.ts` (in-process token bucket behind a small interface so the counter store is pluggable per the constitution's durable-counter note) (FR-020).
- [ ] T036 [US2] Add `POST` / `GET` / `DELETE /v1/nodes/:id/presence` in new `apps/sync-server/src/presence-routes.ts`: each gates on node-read (`policy.assertCan(policyPrincipal(p), 'node:read')` + node-exists-in-workspace check); heartbeat to missing/unreadable node ⇒ machine-readable code with no presence written (FR-017); last-seen is the **server** clock, never client-supplied (clock-skew constraint); apply the rate limiter from T035; `{ data, meta }` envelope on every response (depends on T034, T035).
- [ ] T037 [US2] Register presence routes, construct `PgPresenceStore`, and start the bounded periodic presence sweep timer in `apps/sync-server/src/routes.ts` + `apps/sync-server/src/app.ts` (sweep interval ~expiry window; ensure the timer is cleared on server close to keep tests clean) (depends on T034, T036).
- [ ] T038 [P] [US2] Add `heartbeat(nodeId)`, `getPresence(nodeId)`, `leavePresence(nodeId)` to `packages/api-client/src/client.ts` and `PresenceViewer` DTO to `packages/api-client/src/types.ts` (typed unwrap + error mapping) (depends on T036 for contract shape; testable against T030).
- [ ] T039 [P] [US2] Add `apps/web/src/hooks/use-presence.ts`: heartbeat-on-interval (~15s) + poll viewers (~3-5s) + leave-on-unmount; purge cache on workspace switch (depends on T038).
- [ ] T040 [US2] Add `apps/web/src/components/presence-bar.tsx`: avatar/name strip of current viewers for the open node, driven by `use-presence.ts`; empty + error states never blank-screen (depends on T039).

**Checkpoint**: US2 is fully functional and independently testable — REST heartbeat presence with server-clock expiry, refresh-in-place, leave, sweep, rate-limit, isolation, and a viewers UI. US1 and US2 both work independently.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Validation, gate-green, and downstream reuse across both stories.

- [ ] T041 [P] [POLISH] Author/refresh the Phase 0/1 design artifacts referenced by plan.md: `specs/052-presence-conflict-inbox/research.md` (store-vs-edges decision, expiry/sweep strategy, idempotent-resolve race), `specs/052-presence-conflict-inbox/data-model.md` (both tables + entity shapes), `specs/052-presence-conflict-inbox/quickstart.md`, and `specs/052-presence-conflict-inbox/contracts/` OpenAPI for the five endpoints.
- [ ] T042 [P] [POLISH] Wire the shared surfaces into `apps/mobile/` (downstream): consume `@novaflow/api-client` conflict + presence methods and `@novaflow/presence` selection/expiry logic so mobile reuses the awareness/inbox logic (Art. X — shared core, thin shells).
- [ ] T043 [POLISH] Run quickstart.md end-to-end against a live server via the `run-app` skill: force a conflict → restart → `GET`/resolve; two-client heartbeat → expiry drop-off (validates SC-001/SC-002/SC-006 on a real socket).
- [ ] T044 [POLISH] Run the full hard gate: `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration` + `invariants` projects; confirm DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset and all named invariants (INV-PRESENCE-NOT-IN-GRAPH, INV-CONFLICT-DEDUP, INV-RESOLVE-ONCE, INV-WORKSPACE-ISOLATION) pass.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS both user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. Independent of US2.
- **User Story 2 (Phase 4)**: Depends on Foundational. Independent of US1.
- **Polish (Phase 5)**: Depends on the desired user stories being complete (T043/T044 require US1+US2; T041/T042 can begin earlier).

### User Story Dependencies

- **US1 (P1 — conflict inbox)**: Needs Foundational (T004 migration, T006 Actions). No dependency on US2. This is the MVP.
- **US2 (P2 — presence)**: Needs Foundational (T004 migration, T008 edge-type recognition). No dependency on US1. Reuses `node:read` (no new Action).

### Within Each User Story

- Tests (T009–T015 for US1; T026–T031 for US2) are written FIRST and must FAIL before implementation.
- Ports before adapters before services before routes before client before hooks before UI:
  - US1: T016 → T017 → T018 → T019 → T020 → T021 → T022 → T023 → T024 → T025.
  - US2: T032 → T033 → T034 → T036 → T037 → T038 → T039 → T040 (T035 rate-limiter parallel, joined at T036).

### Critical path

T001/T002 → T003 → T004 → (US1: T016→T018→T020→T021→T022→T025) and (US2: T032→T033→T034→T036→T037→T040) → T043 → T044.

## Parallel Opportunities

- **Setup**: T001 and T002 run in parallel (different packages); T003 joins them.
- **Foundational**: T006 (permissions), T008 (edge-types), and the test T005 (after T004) touch different packages and run in parallel once T004 lands. T007 parallels T006.
- **Across stories**: After Phase 2, US1 (Phase 3) and US2 (Phase 4) run fully in parallel — disjoint files except shared `routes.ts`/`app.ts`/`client.ts`/`types.ts`/`client.unit.test.ts`, which must be serialized between the two stories' edits (T022↔T037, T023↔T038, T014↔T030).
- **Tests within a story**: T009–T015 (US1) all `[P]`; T026–T031 (US2) all `[P]` — different files, no interdependencies.
- **Adapters/limiter**: T017 (`InMemoryConflictStore`) parallel to other US1 work after T016; T035 (rate limiter) parallel to T032–T034.
- **Polish**: T041 (docs) and T042 (mobile) parallel; T043/T044 serialized at the end.

---

## Notes

- `[P]` = different files, no incomplete-task dependency. Shared files (`routes.ts`, `app.ts`, `packages/api-client/src/client.ts`, `types.ts`, `client.unit.test.ts`) are intentionally NOT marked `[P]` across the two stories — serialize edits to them.
- The constitution's durable-state rule is satisfied: the conflict store moves from `Map` to `PgConflictStore`; presence has its own durable table with a bounded sweep; the heartbeat rate-limit counter sits behind a pluggable interface.
- DB-backed tests (T005, T011, T012, T013, T027, T028, T029) skip cleanly when `TEST_DATABASE_URL` is unset.
- Commit after each task or logical group; stop at either user-story checkpoint to validate independently. US1 alone is a shippable MVP.
