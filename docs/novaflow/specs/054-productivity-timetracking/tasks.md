# Tasks: Productivity — WIP Limits, Celebrations & Time-Tracking

**Input**: Design documents from `/specs/054-productivity-timetracking/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by the NovaFlow constitution (Principle I — invariant-first; Development Workflow —
unit + integration + invariants Vitest projects). Every test task below names a real file path under the
correct Vitest project lane.

**Organization**: Tasks are grouped by user story (US1/US2/US3) so each story is independently
implementable, testable, and deliverable as an MVP increment.

## Named safety invariants this epic proves

1. **INV-TIME-SUM** — A task's total tracked time always equals the exact sum of its TimeEntry durations;
   no entry is duplicated or dropped (SC-004). Proven in `packages/view-blocks/src/time-tracking.invariant.test.ts`.
2. **INV-REPLAY-ONCE** — A retried/offline-replayed TimeEntry create carrying the same `Idempotency-Key`
   yields exactly one TimeEntry node (SC-003, Principle VI). Proven in `apps/sync-server/src/timeentry.invariant.test.ts`.
3. **INV-TENANT-ISO** — No WIP count, TimeEntry aggregation, or throughput sample ever includes data from
   another user or another workspace (SC-006, Principle II). Proven in
   `packages/view-blocks/src/view-blocks.invariant.test.ts` (WIP, read-side) and
   `apps/sync-server/src/timeentry.invariant.test.ts` (DB-backed cross-workspace unreachability).
4. **INV-NO-DOUBLE-COMPLETE** — A task completed, reopened, and recompleted within a period is counted once
   in throughput (SC-008). Proven in `packages/forecasting/src/throughput.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3) or a phase tag (Setup/Foundational/Polish)
- Exact NovaFlow file paths are in each description

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Author the design contracts so every downstream package builds to the same shapes. No runtime
code yet.

- [ ] T001 [P] [Setup] Author `specs/054-productivity-timetracking/data-model.md`: TimeEntry node
  (`startedAt`, `endedAt`, `durationSeconds`, `source: focus|manual`, `note?`, `created_by`), `tracked_for`
  edge (TimeEntry→Task), WipLimit config (jsonb on workspace/account `properties`), and the throughput
  projection shape mapped to `ForecastInput.throughputSamples`.
- [ ] T002 [P] [Setup] Author `specs/054-productivity-timetracking/contracts/timeentry.contract.md`:
  TimeEntry create/list request + `{ data, meta }` response DTOs, `Idempotency-Key` header usage, and the
  validation error codes (`time_entry.end_before_start`, `time_entry.duration_negative`,
  `time_entry.duration_over_cap`).
- [ ] T003 [P] [Setup] Author `specs/054-productivity-timetracking/contracts/wip-throughput.contract.md`:
  WIP-limit config read/write shape (status→limit map, per-user override) and the throughput series DTO
  (period buckets, counts, timezone) consumed by epic 048.
- [ ] T004 [P] [Setup] Author `specs/054-productivity-timetracking/quickstart.md`: start/stop a focus
  session, log manual time, view a task total, trip a WIP warning, see a celebration, fetch throughput.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Register the new graph vocabulary (node + edge types) and the shared DTOs that EVERY user
story depends on. Until the `TimeEntry` node type and `tracked_for` edge type exist in `graph-core`, no
write, read, or derivation can compile.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 [Foundational] Add `TimeEntry` to `SYSTEM_NODE_TYPES` with its property schema
  (`startedAt:date`, `endedAt:date`, `durationSeconds:number`, `source:enum[focus,manual]`, `note:string?`)
  in `packages/graph-core/src/domain/node-types.ts`.
- [ ] T006 [Foundational] Add `tracked_for` to `SYSTEM_EDGE_TYPES` (TimeEntry→Task, direction + cardinality)
  in `packages/graph-core/src/domain/edge-types.ts`.
- [ ] T007 [Foundational] Extend node/edge registry coverage to assert `TimeEntry` and `tracked_for` are
  registered with the correct schema in `packages/graph-core/src/domain/node-types.unit.test.ts`.
- [ ] T008 [P] [Foundational] Add the shared `TimeEntry` DTO, `WipLimitConfig` type, and `ThroughputSeries`
  type to `packages/api-client/src/types.ts` (single source consumed by web, mobile, and epic 048).

**Checkpoint**: Graph vocabulary + shared DTOs exist — user stories can now proceed (in parallel if staffed).

---

## Phase 3: User Story 1 — Persist my focus sessions and time worked (Priority: P1) 🎯 MVP

**Goal**: Tracked work (focus session or manual log) becomes a durable `TimeEntry` node linked to its task
and author, idempotent on replay, workspace-scoped, ownership-enforced, validated (never a 500), and
queryable as a per-task total that survives reload and a second client.

**Independent Test**: Start a timer against a task, stop it, reload (or query from another client) — a
TimeEntry node with the elapsed duration exists, linked to the task and author, and survives. Manual entry
yields the same record; a duplicate `Idempotency-Key` create yields exactly one node.

### Tests for User Story 1 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T009 [P] [US1] Unit test pure TimeEntry validation (end≥start, duration≥0, 24h cap → typed error
  codes) and per-task total sum in `packages/view-blocks/src/time-tracking.unit.test.ts`.
- [ ] T010 [P] [US1] **Invariant** INV-TIME-SUM: total tracked time = exact sum of entry durations across
  random entry sets (no duplication/drop) in `packages/view-blocks/src/time-tracking.invariant.test.ts`.
- [ ] T011 [P] [US1] Unit test focus-session heartbeat cadence (≤60s persistence) and auto-stop-and-persist
  of the prior session when a new one starts (single active per user) in
  `apps/web/src/lib/focus-session.unit.test.ts`.
- [ ] T012 [P] [US1] Integration test (DB-backed; skips when `TEST_DATABASE_URL` unset): create a TimeEntry
  via `POST /v1/nodes` + `tracked_for` via `POST /v1/edges`, list/aggregate per task, reject end<start with
  a machine-readable code (never 500), and reject a cross-workspace/non-member write — in
  `apps/sync-server/src/timeentry.integration.test.ts`.
- [ ] T013 [P] [US1] **Invariant** INV-REPLAY-ONCE + INV-TENANT-ISO (write side): replaying a create with
  the same `Idempotency-Key` yields exactly one TimeEntry, and a TimeEntry in workspace A is unreachable
  from workspace B — in `apps/sync-server/src/timeentry.invariant.test.ts`.

### Implementation for User Story 1

- [ ] T014 [P] [US1] Implement pure `time-tracking` derivation — `validateTimeEntry` (end≥start, dur≥0, 24h
  cap → typed `shared-kernel` errors) and `totalTrackedSeconds(entries)` — in
  `packages/view-blocks/src/time-tracking.ts`.
- [ ] T015 [US1] Export the time-tracking derivation from `packages/view-blocks/src/index.ts` (extend any
  shared TimeEntry view type in `packages/view-blocks/src/types.ts` if needed).
- [ ] T016 [P] [US1] Extend the pure Pomodoro reducer with elapsed-focus accounting for materialize-on-stop
  (no behavior change to existing phases) in `apps/web/src/lib/pomodoro.ts`.
- [ ] T017 [US1] Implement `focus-session.ts`: heartbeat persistence (≤60s cadence), materialize-to-TimeEntry
  on stop, single-active-per-user policy (start auto-stops + persists prior) in
  `apps/web/src/lib/focus-session.ts` (depends on T016).
- [ ] T018 [P] [US1] Add typed `createTimeEntry` / `listTimeEntries` (envelope unwrap, `Idempotency-Key`
  header, error-code → typed error mapping) to `packages/api-client/src/client.ts`.
- [ ] T019 [P] [US1] Extend client coverage for `createTimeEntry` / `listTimeEntries` (envelope unwrap +
  error mapping + idempotency header) in `packages/api-client/src/client.unit.test.ts`.
- [ ] T020 [US1] Wire server-side TimeEntry write path on the existing `POST /v1/nodes` / `POST /v1/edges`
  surface: validate inputs (end≥start, dur≥0, ≤24h → machine-readable code, never 500), enforce
  workspace-scope + `created_by` ownership via the policy service, record an `audit_log` entry, and reuse the
  existing `Idempotency-Key` preHandler — in `apps/sync-server/src/routes.ts`.
- [ ] T021 [US1] Implement `use-time-tracking.ts` hook: start/stop/manual-log mutations (offline-queued via
  `api-client`) + per-task totals query, invalidating `use-nodes` on write, in
  `apps/web/src/hooks/use-time-tracking.ts` (depends on T017, T018).
- [ ] T022 [US1] Bind `pomodoro-timer.tsx` start/stop to a focus session against the selected task (replace
  evaporating component state with the durable session) in `apps/web/src/components/pomodoro-timer.tsx`
  (depends on T017, T021).
- [ ] T023 [P] [US1] Implement `time-log.tsx`: per-task TimeEntry list + total (from `totalTrackedSeconds`) +
  manual-entry form (start/end or duration) in `apps/web/src/components/time-log.tsx` (depends on T021).

**Checkpoint**: US1 fully functional — durable, idempotent, scoped, validated, queryable time-tracking that
survives reload. This is the deployable MVP.

---

## Phase 4: User Story 2 — Warn me before I overload a status bucket (WIP limits) (Priority: P2)

**Goal**: My Day surfaces a clear over-limit warning (status, count vs. limit) when the owned in-progress
count strictly exceeds a configured per-workspace (optional per-user) limit, inclusive boundary, opt-in,
reactive, and scoped to the caller's own visible tasks.

**Independent Test**: With limit 3 and 4 owned in-progress tasks, My Day shows an over-limit warning naming
the bucket and 4 vs 3; with ≤3 it shows none; moving one to done clears it without reload; absent/zero/
negative limit shows nothing.

### Tests for User Story 2 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T024 [P] [US2] Unit test pure WIP derivation: over-limit iff owned in-progress count > limit
  (at-limit no warning), absent/zero/negative limit ⇒ no warning, only configured statuses evaluated — in
  `packages/view-blocks/src/wip.unit.test.ts`.
- [ ] T025 [P] [US2] **Invariant** INV-TENANT-ISO (read side): WIP counts include only tasks the caller
  owns and can see in the current workspace (no cross-user / cross-workspace leakage) — extend
  `packages/view-blocks/src/view-blocks.invariant.test.ts`.
- [ ] T026 [P] [US2] Component test: My Day renders the over-limit warning when over, none at/under limit,
  and clears reactively when a task moves to done — extend `apps/web/src/components/my-day-page.unit.test.tsx`.

### Implementation for User Story 2

- [ ] T027 [P] [US2] Implement pure `wip.ts`: `evaluateWip(tasks, ownerId, config)` → count owned
  in-progress vs limit, inclusive boundary, treat absent/zero/negative as no-limit, only configured
  statuses — in `packages/view-blocks/src/wip.ts`.
- [ ] T028 [US2] Export the WIP derivation from `packages/view-blocks/src/index.ts` (add WipLimit view type
  to `packages/view-blocks/src/types.ts` if needed).
- [ ] T029 [US2] Add WIP-limit config read/write on the workspace surface (jsonb on workspace/account
  `properties`, workspace-scoped) in `apps/sync-server/src/routes.ts`.
- [ ] T030 [P] [US2] Implement `wip-warning.tsx`: thin presentation over `view-blocks/wip` (names status,
  shows count vs limit) in `apps/web/src/components/wip-warning.tsx` (depends on T027).
- [ ] T031 [US2] Render the WIP warning in My Day from the already-fetched task set, reacting to status
  changes without a page reload, in `apps/web/src/components/my-day-view.tsx` (depends on T027, T030).

**Checkpoint**: US1 AND US2 both work independently — My Day is WIP-aware with correct boundaries and zero
leakage.

---

## Phase 5: User Story 3 — Celebrate completed work and feed real throughput (Priority: P3)

**Goal**: A genuine open→done transition shows one dismissible, coalesced celebration; and a pure throughput
projection (completed tasks per period over a window, timezone-consistent, reopen-safe) produces the
empirical `ForecastInput.throughputSamples` epic 048 consumes — empty/zero series when none, never an error.

**Independent Test**: Marking a task done surfaces one dismissible celebration that doesn't reappear on
refresh; bulk-completing N shows at most one; throughput over a window returns real per-period completed
counts (reopened-then-recompleted counted once) shaped for forecasting.

### Tests for User Story 3 ⚠️ (write FIRST, ensure they FAIL before implementation)

- [ ] T032 [P] [US3] Unit test celebration logic: single-fire on a real open→done transition, per-batch
  coalescing (bulk ⇒ one), re-fire on a genuine new open→done (not on idempotent re-saves) — in
  `packages/view-blocks/src/celebrations.unit.test.ts`.
- [ ] T033 [P] [US3] Unit test throughput projection: per-period completed counts, empty window ⇒ well-formed
  zero series, timezone-consistent bucketing — in `packages/forecasting/src/throughput.unit.test.ts`.
- [ ] T034 [P] [US3] **Invariant** INV-NO-DOUBLE-COMPLETE: a task completed→reopened→recompleted within a
  period is counted once — in `packages/forecasting/src/throughput.invariant.test.ts`.
- [ ] T035 [P] [US3] Unit test that `forecast.ts` fed by the real throughput series reports `samplesUsed > 0`
  when completions exist and handles the empty series without error — extend
  `packages/forecasting/src/forecast.unit.test.ts`.

### Implementation for User Story 3

- [ ] T036 [P] [US3] Implement pure `celebrations.ts`: open→done transition detection + per-batch coalescing
  (at most one celebration per completion batch) + dismissal/seen tracking in
  `packages/view-blocks/src/celebrations.ts`.
- [ ] T037 [US3] Export celebrations from `packages/view-blocks/src/index.ts`.
- [ ] T038 [P] [US3] Implement pure `throughput.ts`: completed-tasks-per-period projection over a window from
  Task completion history (+ TimeEntry augmentation), timezone-consistent, reopen-safe, shaped as
  `ForecastInput.throughputSamples`, in `packages/forecasting/src/throughput.ts`.
- [ ] T039 [US3] Export the throughput projection from `packages/forecasting/src/index.ts` (depends on T038).
- [ ] T040 [US3] Expose the throughput series for epic 048's analytics route (workspace/optional-user scoped,
  envelope, empty-series-not-error) in `apps/sync-server/src/routes.ts` (depends on T038).
- [ ] T041 [P] [US3] Implement `celebration.tsx`: thin, dismissible, coalesced celebration over
  `view-blocks/celebrations` in `apps/web/src/components/celebration.tsx` (depends on T036).
- [ ] T042 [US3] Render the celebration in My Day on a server-confirmed open→done transition (once per event,
  coalesced for bulk) in `apps/web/src/components/my-day-view.tsx` (depends on T036, T041).

**Checkpoint**: All three user stories independently functional — durable time, WIP warnings, celebrations,
and real throughput feeding forecasting.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Mobile parity via shared core, audit verification, and full-gate green-up across all stories.

- [ ] T043 [P] [Polish] Verify the bare-RN shell can import the shared derivations (view-blocks wip /
  time-tracking / celebrations, forecasting throughput, api-client TimeEntry) with no per-platform
  duplication; wire a minimal mobile read surface in `apps/mobile/src/` (FR-024 shared-core reuse).
- [ ] T044 [P] [Polish] Confirm `audit_log` records TimeEntry create/edit and celebration-triggering
  completions (FR-025) within `apps/sync-server/src/timeentry.integration.test.ts`.
- [ ] T045 [P] [Polish] Run `specs/054-productivity-timetracking/quickstart.md` end-to-end against the
  sync-server (start/stop session, manual log, total, WIP trip, celebration, throughput fetch).
- [ ] T046 [Polish] Run the full gate — `pnpm turbo run typecheck lint build` plus Vitest `unit` +
  `integration` + `invariants` projects — and resolve any failures across all touched packages/apps.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately. All four tasks are [P].
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS all user stories** — T005/T006/T007 register the
  `TimeEntry` node + `tracked_for` edge that every story compiles against; T008 supplies shared DTOs.
- **User Stories (Phases 3–5)**: All depend on Foundational completion. After that they may proceed in
  parallel (if staffed) or sequentially in priority order P1 → P2 → P3.
- **Polish (Phase 6)**: Depends on all targeted user stories being complete.

### User Story Dependencies

- **US1 (P1)**: Depends only on Foundational. No dependency on US2/US3. This is the load-bearing MVP and the
  prerequisite for US3's real throughput (it needs persisted TimeEntry nodes to augment counts).
- **US2 (P2)**: Depends only on Foundational. Pure read-side derivation over already-fetched tasks — fully
  independent of US1.
- **US3 (P3)**: Depends on Foundational; composes US1 (TimeEntry data augments throughput) and US2
  (completion detection mirrors status-change reactivity). Celebrations + the throughput count are
  observable independently, but the "real throughput from tracked time" half is strongest once US1 ships.

### Within Each User Story

- Tests are written FIRST and MUST FAIL before implementation (constitution: invariant-first).
- Graph types (Phase 2) before derivations; pure derivations before the routes/hooks/components that consume
  them; package exports before app consumers.
- Specifically: T014→T015; T016→T017→T021→T022; T018→T019; T027→T028→T030→T031; T036→T037→T041→T042;
  T038→T039→T040.

### Parallel Opportunities

- **Setup**: T001, T002, T003, T004 all run in parallel.
- **Foundational**: T005/T006 are same-package sibling files (sequence then T007); T008 (`api-client`) is
  fully parallel to the `graph-core` work.
- **Across stories (after Phase 2)**: US1, US2, US3 can be developed by three developers in parallel.
- **Within US1**: tests T009/T010/T011/T012/T013 run in parallel; implementation T014, T016, T018, T023
  touch different files and parallelize (T015/T017/T020/T021/T022 sequence on their deps).
- **Within US2**: tests T024/T025/T026 in parallel; T027 and T030 parallel-safe (different files).
- **Within US3**: tests T032/T033/T034/T035 in parallel; T036, T038, T041 touch different files and
  parallelize.
- **Polish**: T043, T044, T045 in parallel; T046 (full gate) runs last.

---

## Notes

- [P] = different files, no dependencies. [Story] = traceability to US1/US2/US3 (or phase tag).
- No new DB migration: TimeEntry reuses `nodes`/`edges`; WIP config is jsonb on workspace/account;
  `idempotency_keys` + `audit_log` already exist (per plan Structure Decision).
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Adversarial review applies to the risky slices in US1 (idempotency/exactly-once T013, offline replay,
  ownership/workspace scoping T012/T020) beyond the invariant suites.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
