# Tasks: Critical-Path & Scheduling Dashboard

**Feature Branch**: `047-critical-path-dashboard`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/047-critical-path-dashboard/` — [spec.md](./spec.md), [plan.md](./plan.md)

**Tests**: REQUIRED. The NovaFlow constitution mandates at least one named safety-invariant test per
feature plus unit/integration coverage (Vitest projects `unit` / `integration` / `invariants`). DB-backed
integration/invariant tests MUST skip cleanly when `TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story (US1 P1 → US2 P2 → US3 P3) so each story is independently
implementable and testable. The CPM math in `packages/scheduling/src/cpm.ts`
(`criticalPath:36` / `fromDependsOn:184` / `slipImpact:203`) is **reused verbatim — never reimplemented**.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on another uncompleted task)
- **[Story]**: US1 / US2 / US3, or blank for Setup/Foundational/Polish
- All paths are exact NovaFlow monorepo paths.

## Named Safety Invariants (the trust spine for this feature)

- **SCHEDULE-TENANT-ISOLATION** — a schedule for workspace W reads 0 nodes/edges from another workspace
  (FR-007, SC-005) → `apps/sync-server/src/scheduling-tenant.invariant.test.ts`
- **CYCLE-NEVER-500** — a `depends_on` cycle (incl. self-dependency) yields a typed
  `VALIDATION_FAILED` / `DEPENDENCY_CYCLE` error, 0 × 500 (FR-006, SC-004) →
  `apps/sync-server/src/api-error.invariant.test.ts`
- **WHATIF-NO-WRITE** — a what-if leaves the modeled task's stored duration, `crdt_ops` count, and
  `audit_log` count unchanged (FR-009/FR-015, SC-007) →
  `apps/sync-server/src/scheduling-readonly.invariant.test.ts`
- **SLIP-RISK-MATCHES-SLACK** — every zero-slack task is `critical`, every above-threshold task `safe`,
  0 misclassifications against the engine slack (FR-005, SC-006) →
  `packages/scheduling/src/slip-risk.invariant.test.ts`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Wire package dependencies so the new scheduling assembler/service can consume graph-core
ports. No new tables, node types, or edge types (per plan: zero DDL, zero new types).

- [ ] T001 Add `@novaflow/graph-core` (for `GraphService` / `NodeQuery` / `GraphNode` / `GraphEdge` /
  `EdgeRepository` types and ports) to `dependencies` in `packages/scheduling/package.json`; run
  `pnpm install` so the workspace link resolves.
- [ ] T002 [P] Confirm `packages/scheduling/tsconfig.json` references/extends the base strict config
  (`strict`, `noUncheckedIndexedAccess`) and add a project reference to `packages/graph-core` if the repo
  uses TS project references; no behavior change.
- [ ] T003 [P] Verify epic-040 prerequisite is present: `EdgeRepository.byType(workspaceId, type)` exists
  in `packages/graph-core/src/domain/ports.ts` and `packages/graph-core/src/infrastructure/pg-edge-repository.ts`,
  and that `GET /v1/edges` (filterable by type) is registered in `apps/sync-server/src/routes.ts`. Record
  in the task PR description which read port the service will use (`edges.byType` directly, or a
  `GraphService.edgesByType` passthrough added in T005).

**Checkpoint**: Scheduling package can import graph-core types; edge read port confirmed available.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The framework-agnostic schedule assembler, the read-only `SchedulingService`, and the
graph-core edge passthrough every story consumes. **No user-story route/UI work may begin until this phase
is complete** — US1/US2/US3 all read the same assembler + service output.

**⚠️ CRITICAL**: Blocks all user stories.

- [ ] T004 Add a public read-only edge accessor for `depends_on` on the graph port boundary so the
  service does not reach past a port: add `edgesByType(workspaceId: ID, type: string): Promise<GraphEdge[]>`
  to `packages/graph-core/src/application/graph-service.ts` (thin passthrough over `this.edges.byType`),
  export it via `packages/graph-core/src/index.ts`. (Skip the method body if epic-040 already added it;
  still confirm it is exported.)
- [ ] T005 Create the pure, framework-agnostic schedule assembler in
  `packages/scheduling/src/schedule.ts`:
  - `taskFromNode(node)`: map a `task` `GraphNode` to the engine's `Task`, reading duration from
    `properties.estimate` with a default of `0` and a `usedDefaultDuration` boolean (FR-003).
  - `buildSchedule(tasks, dependsOnEdges, { atRiskThreshold = 1 })`: call `fromDependsOn` then
    `criticalPath` (REUSE `cpm.ts` — do not reimplement), and decorate each task with `slipRisk`
    (`critical` slack=0 | `at-risk` 0<slack≤threshold | `safe` slack>threshold) and `usedDefaultDuration`,
    returning `{ duration, criticalPath: id[], tasks: ScheduledTask[] }` (FR-004/FR-005).
  - `runWhatIf(tasks, dependsOnEdges, taskId, candidateDuration)`: validate (`taskId` exists, duration is
    a finite non-negative number) then call `slipImpact` (REUSE `cpm.ts`), returning
    `{ baselineDuration, newDuration, movedMilestone }`; throw the shared `ValidationFailedError` /
    `NotFoundError` for bad input (FR-009/FR-010).
  - Define exported result types `ScheduleResult`, `ScheduledTask`, `SlipRisk`, `WhatIfResult`.
- [ ] T006 Create the read-only `SchedulingService` in `packages/scheduling/src/scheduling-service.ts`
  with `constructor(deps: { graph: GraphService })`:
  - `schedule(workspaceId, scope?)`: `graph.query(workspaceId, { type: 'task' })` +
    `graph.edgesByType(workspaceId, 'depends_on')`, map nodes via `taskFromNode`, then `buildSchedule`;
    workspace-scoped, no writes (FR-001/FR-002/FR-007).
  - `whatIf(workspaceId, { taskId, duration })`: same two reads → `runWhatIf`; performs **zero** writes to
    `nodes` / `edges` / `crdt_ops` / `audit_log` (FR-009/FR-015).
  - Both methods are deterministic and side-effect-free.
- [ ] T007 Extend `packages/scheduling/src/index.ts` to export `buildSchedule`, `taskFromNode`,
  `runWhatIf`, `SchedulingService`, and the new DTO types (`ScheduleResult`, `ScheduledTask`, `SlipRisk`,
  `WhatIfResult`) so server + api-client can consume them.

**Checkpoint**: A pure assembler and a workspace-scoped read-only service exist and are exported. User
stories can now proceed.

---

## Phase 3: User Story 1 - See the project critical path (Priority: P1) 🎯 MVP

**Goal**: A read-only `GET /v1/schedule` route + a thin web Schedule screen that render the live-computed
project duration, the ordered critical path, and per-task ES/EF/LS/LF + slack, with critical tasks visually
flagged — all workspace-scoped and behind RBAC.

**Independent Test**: Seed a workspace with task nodes carrying `estimate` durations and `depends_on`
edges (A(2d)→B(3d)→C(1d) and A→D(1d)→C); call `GET /v1/schedule` and assert duration 6 and critical path
`[A,B,C]` with D positive slack; open the dashboard and confirm the same numbers render with A/B/C flagged.

### Tests for User Story 1 (write FIRST, ensure they FAIL before implementation) ⚠️

- [ ] T008 [P] [US1] Unit tests for the assembler in `packages/scheduling/src/schedule.unit.test.ts`:
  duration default = 0 + `usedDefaultDuration` marker (FR-003); A→B→C+A→D→C ⇒ duration 6, critical
  `[A,B,C]`, D positive slack (US1 AS-1/AS-3); empty project ⇒ duration 0 + empty path (edge case);
  duplicate `depends_on` edge does not change result (edge case); edge to unknown id ignored (edge case).
- [ ] T009 [P] [US1] **SCHEDULE-TENANT-ISOLATION** invariant test in
  `apps/sync-server/src/scheduling-tenant.invariant.test.ts`: seed workspaces W and W2 each with
  tasks/`depends_on` edges; assert `GET /v1/schedule` for W returns only W's schedule and reads 0
  nodes/edges from W2, including a stray cross-workspace edge id (FR-007, SC-005, US1 AS-4).
- [ ] T010 [P] [US1] DB-backed integration test in `apps/sync-server/src/routes.integration.test.ts`
  (extend): `GET /v1/schedule` happy path (A→B→C+A→D→C ⇒ duration 6, critical `[A,B,C]`, per-task
  ES/EF/LS/LF/slack present, D positive slack); empty-project ⇒ duration 0 + empty path; unauthorized
  role ⇒ `FORBIDDEN` envelope and no schedule data (US1 AS-5, FR-008). Skip cleanly without
  `TEST_DATABASE_URL`.
- [ ] T011 [P] [US1] Unit tests for the api-client schedule method in
  `packages/api-client/src/client.unit.test.ts` (extend): `schedule()` unwraps `.data`, maps
  `{ error: { code } }` to a typed `ApiError` (FR-016).
- [ ] T012 [P] [US1] Unit tests for the view selector in `packages/view-blocks/src/schedule.unit.test.ts`:
  critical-first row ordering, project-duration + critical-path view model, empty/zero-state flags (FR-013).
- [ ] T013 [P] [US1] Component unit test in `apps/web/src/components/schedule-view.unit.test.tsx`:
  renders project duration, critical-path chain, per-task table with critical flag; renders zero-state on
  empty schedule (FR-011/FR-013, US1 AS-2/AS-3, SC-008).

### Implementation for User Story 1

- [ ] T014 [US1] Add the read-only `GET /v1/schedule` route to `apps/sync-server/src/routes.ts`:
  construct `SchedulingService({ graph })`; guard with `requirePrincipal` then
  `policy.assertCan(policyPrincipal(p), 'node:read')`; accept optional `scope` query param; call
  `svc.schedule(workspaceId, scope?)`; return via the `envelope()` helper under `{ data, meta }`
  (FR-001/FR-004/FR-008, Principle IX).
- [ ] T015 [P] [US1] Add `ScheduleResult` / `ScheduledTask` / `SlipRisk` DTO types mirroring the server
  wire shape to `packages/api-client/src/types.ts`, and re-export them from
  `packages/api-client/src/index.ts`.
- [ ] T016 [US1] Add `schedule(scope?)` to `packages/api-client/src/client.ts`: `GET /v1/schedule`,
  unwrap `.data`, map error codes to typed errors (depends on T015) (FR-016).
- [ ] T017 [P] [US1] Add the shared schedule view selector `buildScheduleView(result, { filter?, sort? })`
  to `packages/view-blocks/src/schedule.ts` (rows + critical path + duration view model; critical-first
  ordering; empty/zero-state flags) and export it from `packages/view-blocks/src/index.ts` (FR-014).
- [ ] T018 [US1] Add the workspace-scoped TanStack Query hook `use-schedule.ts` in
  `apps/web/src/hooks/use-schedule.ts`: queryKey includes the active workspace id so a workspace switch
  purges cached schedule data (FR-016, WORKSPACE-PURGE); calls `client.schedule()` (depends on T016).
- [ ] T019 [US1] Create the thin React screen `apps/web/src/components/schedule-view.tsx`: render project
  duration, ordered critical path, and the per-task ES/LS/EF/LF/slack table with critical tasks visually
  flagged; consume `use-schedule` + `buildScheduleView`; wrap in the existing `ErrorBoundary` and render
  empty/zero-state banners (FR-011/FR-013) (depends on T017, T018).
- [ ] T020 [US1] Register the screen in `apps/web/src/components/app-shell.tsx`: add `['/schedule',
  'Schedule']` to NAV and `<Route path="/schedule" element={<ScheduleView/>} />` (depends on T019).

**Checkpoint**: `GET /v1/schedule` returns the correct critical path under RBAC + workspace isolation, and
the web Schedule screen renders it. US1 is independently shippable (MVP).

---

## Phase 4: User Story 2 - Surface slip-risk flags on tasks (Priority: P2)

**Goal**: Surface the per-task slip-risk classification (`safe`/`at-risk`/`critical`) on the schedule and
on the dashboard, with a filter to show only at-risk + critical tasks.

**Independent Test**: For a seeded project, assert zero-slack tasks ⇒ `critical`, 0<slack≤threshold ⇒
`at-risk`, slack>threshold ⇒ `safe`; open the dashboard and confirm badges render and the risky-only filter
hides safe tasks.

### Tests for User Story 2 (write FIRST, ensure they FAIL) ⚠️

- [ ] T021 [P] [US2] **SLIP-RISK-MATCHES-SLACK** invariant test in
  `packages/scheduling/src/slip-risk.invariant.test.ts`: across generated graphs, every task with slack=0
  is `critical`, every task with slack>threshold is `safe`, every 0<slack≤threshold is `at-risk`, with 0
  misclassifications against the engine's slack output (FR-005, SC-006).
- [ ] T022 [P] [US2] Extend `packages/scheduling/src/schedule.unit.test.ts`: assert `buildSchedule`
  classifies slip-risk at the default threshold (1) and at a configured threshold (boundary: slack exactly
  = threshold ⇒ `at-risk`; slack = threshold+1 ⇒ `safe`) (FR-005, US2 AS-1/AS-2/AS-3).
- [ ] T023 [P] [US2] Extend `packages/view-blocks/src/schedule.unit.test.ts`: `buildScheduleView` with
  `filter: 'risky'` returns only `at-risk` + `critical` rows and excludes `safe` (FR-012, US2 AS-4).
- [ ] T024 [P] [US2] Extend `apps/web/src/components/schedule-view.unit.test.tsx`: renders slip-risk
  badges per task and the risky-only filter toggle hides safe tasks (FR-012, US2 AS-4).

### Implementation for User Story 2

- [ ] T025 [US2] Ensure `buildSchedule` (in `packages/scheduling/src/schedule.ts`) emits `slipRisk` per
  task with a configurable `atRiskThreshold` (default 1) and that `ScheduledTask` carries the `slipRisk`
  field; thread the threshold through `SchedulingService.schedule` and the route as an optional param
  (FR-005). (Builds on the Foundational T005 assembler.)
- [ ] T026 [P] [US2] Ensure the `SlipRisk` field is present on the `ScheduledTask` DTO in
  `packages/api-client/src/types.ts` and flows through `client.schedule()` (no extra fetch; same payload).
- [ ] T027 [US2] Extend `buildScheduleView` in `packages/view-blocks/src/schedule.ts` to support
  `filter: 'all' | 'risky'` (risky = at-risk + critical) and expose per-row slip-risk badge data (FR-012)
  (depends on T025).
- [ ] T028 [US2] Extend `apps/web/src/components/schedule-view.tsx`: render slip-risk badges (color/badge
  distinguishing safe/at-risk/critical) and add the risky-only filter toggle wired to `buildScheduleView`
  (FR-012, US2 AS-4) (depends on T027).

**Checkpoint**: Slip-risk flags are computed, returned, and rendered with a risky-only filter. US1 + US2
both work independently.

---

## Phase 5: User Story 3 - Model a slip and see the milestone impact (Priority: P3)

**Goal**: A read-only `POST /v1/schedule/whatif` route + a web what-if modeler that returns baseline
duration, recomputed duration, and whether the milestone moved — with zero persisted mutation.

**Independent Test**: Submit `{ taskId: B, duration: 6 }` for A→B→C (B@3d, baseline 6) and assert baseline
6, new 9, moved=true; submit a non-critical task within slack and assert unchanged + moved=false; assert no
stored-duration / op / audit change; submit an unknown task id and assert a precise validation error.

### Tests for User Story 3 (write FIRST, ensure they FAIL) ⚠️

- [ ] T029 [P] [US3] **WHATIF-NO-WRITE** invariant test in
  `apps/sync-server/src/scheduling-readonly.invariant.test.ts`: a `POST /v1/schedule/whatif` leaves the
  modeled task's stored `estimate`, the `crdt_ops` row count, and the `audit_log` row count unchanged
  (FR-009/FR-015, SC-007, US3 AS-3). Skip cleanly without `TEST_DATABASE_URL`.
- [ ] T030 [P] [US3] **CYCLE-NEVER-500** invariant test in
  `apps/sync-server/src/api-error.invariant.test.ts` (extend or new): a `depends_on` cycle (A→B→A) and a
  self-dependency (A→A) on `GET /v1/schedule` ⇒ `VALIDATION_FAILED` with a `DEPENDENCY_CYCLE` detail and
  0 × 500 (FR-006, SC-004, edge cases). (Cycle detection applies to all stories; placed here so the
  api-error surface is exercised once the endpoints exist.)
- [ ] T031 [P] [US3] Extend `packages/scheduling/src/schedule.unit.test.ts`: `runWhatIf` returns baseline
  6 / new 9 / moved=true for B@6d on A→B→C; returns unchanged + moved=false for a non-critical task within
  slack; throws a validation error for an unknown task id and for a negative duration (FR-009/FR-010, US3
  AS-1/AS-2/AS-4).
- [ ] T032 [P] [US3] Extend `apps/sync-server/src/routes.integration.test.ts`: `POST /v1/schedule/whatif`
  happy path (B@6d ⇒ baseline 6 / new 9 / moved true); bad duration (negative) ⇒ `VALIDATION_FAILED`;
  unknown task id ⇒ `VALIDATION_FAILED` / `NOT_FOUND`; cycle ⇒ `VALIDATION_FAILED` / `DEPENDENCY_CYCLE`
  (FR-006/FR-010, US3 AS-1/AS-4). Skip cleanly without `TEST_DATABASE_URL`.
- [ ] T033 [P] [US3] Extend `packages/api-client/src/client.unit.test.ts`: `scheduleWhatIf()` POSTs the
  body, unwraps `.data`, sends **no** `Idempotency-Key` (pure read), and maps error codes to typed errors
  (FR-016, Principle VI N/A).
- [ ] T034 [P] [US3] Extend `apps/web/src/components/schedule-view.unit.test.tsx`: the what-if modeler
  submits a task id + candidate duration and renders baseline / new / moved result; renders a cycle banner
  on a `DEPENDENCY_CYCLE` error (FR-013, SC-008).

### Implementation for User Story 3

- [ ] T035 [US3] Add the read-only `POST /v1/schedule/whatif` route to `apps/sync-server/src/routes.ts`:
  `requirePrincipal` + `policy.assertCan(policyPrincipal(p), 'node:read')` + Fastify JSON-schema body
  validation `{ taskId: string, duration: number >= 0 }`; call `svc.whatIf(workspaceId, body)`; return the
  `{ data, meta }` envelope; **no** `Idempotency-Key` (pure read, Principle VI) (FR-009/FR-010).
- [ ] T036 [P] [US3] Add `WhatIfInput` / `WhatIfResult` DTO types to `packages/api-client/src/types.ts`
  and re-export from `packages/api-client/src/index.ts`.
- [ ] T037 [US3] Add `scheduleWhatIf(input)` to `packages/api-client/src/client.ts`: `POST
  /v1/schedule/whatif`, unwrap `.data`, no idempotency key, map error codes to typed errors (depends on
  T036) (FR-016).
- [ ] T038 [US3] Add the what-if modeler to `apps/web/src/components/schedule-view.tsx`: a control to pick
  a task + candidate duration, call `client.scheduleWhatIf`, and render baseline / new duration / milestone
  moved; render a cycle/error banner on failure (FR-013) (depends on T037).

**Checkpoint**: All three user stories are independently functional. The what-if modeler runs against a
read-only endpoint with no persisted mutation.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Performance, mobile parity, and gate-green close-out across all stories.

- [ ] T039 [P] [US3] Add a performance assertion (unit or integration) verifying the engine computes a
  1,000-task / 5,000-edge `depends_on` graph in under 1 second of server compute (SC-003) in
  `packages/scheduling/src/schedule.unit.test.ts` (synthetic graph) — never silently truncate.
- [ ] T040 [P] Add a mobile schedule selector reusing `buildScheduleView` from `@novaflow/view-blocks` in
  `apps/mobile/src/selectors/schedule.ts` (shared core, Principle X) with a companion
  `apps/mobile/src/selectors/schedule.unit.test.ts`.
- [ ] T041 [P] Run `quickstart.md` validation (if present) and confirm the run-app smoke test exercises
  `GET /v1/schedule` and `POST /v1/schedule/whatif` end-to-end against a local Postgres.
- [ ] T042 Run the gate locally: `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration`
  + `invariants` projects; fix any failures. Confirm all four named invariants
  (SCHEDULE-TENANT-ISOLATION, CYCLE-NEVER-500, WHATIF-NO-WRITE, SLIP-RISK-MATCHES-SLACK) pass.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup — **BLOCKS all user stories** (the assembler + service +
  edge passthrough are consumed by US1/US2/US3).
- **User Story 1 (Phase 3, P1)**: Depends on Foundational. No dependency on US2/US3 — independently
  shippable MVP.
- **User Story 2 (Phase 4, P2)**: Depends on Foundational; builds on the US1 schedule payload + view
  selector + screen, but is independently testable (slip-risk classification + filter).
- **User Story 3 (Phase 5, P3)**: Depends on Foundational; reuses the US1 route file, client, and screen,
  but the what-if path is independently testable.
- **Polish (Phase 6)**: Depends on the desired user stories being complete.

### Critical Path (sequential spine)

T001 → T004 → T005 → T006 → T007 → (T014 route + T016 client + T017 selector + T018 hook) → T019 screen →
T020 nav. US2 and US3 extend T005/T014/T016/T019 after US1's spine is in place.

### Within Each User Story

- Tests (T008–T013, T021–T024, T029–T034) are written FIRST and must FAIL before implementation.
- Assembler/service (Foundational) before route; route before/with client; selector before screen; screen
  before nav registration.
- Same-file tasks are sequential (not [P]): `routes.ts` (T014, T035), `client.ts` (T016, T037),
  `types.ts` (T015, T036), `schedule.ts` view-blocks (T017, T027), `schedule.tsx` (T019, T028, T038),
  `schedule.ts` scheduling (T005, T025).

## Parallel Opportunities

- **Setup**: T002 and T003 run in parallel (different concerns) after/with T001.
- **Foundational**: mostly sequential (T005→T006→T007 build on each other); T004 can run in parallel with
  T005 (different package).
- **US1 tests**: T008–T013 are all [P] (distinct files) and can be written together before implementation.
- **US1 impl**: T015 (api-client types) and T017 (view selector) are [P] with the route work; the
  screen/hook/nav serialize through `schedule-view.tsx` / `app-shell.tsx`.
- **US2 tests**: T021–T024 all [P].
- **US3 tests**: T029–T034 all [P].
- **Cross-story**: once Foundational completes, US1, US2, and US3 can be staffed in parallel by different
  developers, coordinating only on the shared files noted above (`routes.ts`, `client.ts`, `types.ts`,
  `schedule.tsx`, view-blocks `schedule.ts`, scheduling `schedule.ts`).
- **Polish**: T039, T040, T041 are [P]; T042 (gate) runs last.

---

## Notes

- [P] = different files, no dependency on an uncompleted task. [Story] maps each task to US1/US2/US3 for
  traceability.
- The CPM math (`criticalPath` / `fromDependsOn` / `slipImpact`, `packages/scheduling/src/cpm.ts`) is
  REUSED VERBATIM — no task reimplements it (FR-014).
- Zero new tables, node types, or edge types; the feature performs zero `INSERT`/`UPDATE`/`DELETE` and
  never touches `crdt_ops` or `audit_log` (Principles IV/V/VI N/A-writes).
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Commit after each task or logical group; verify tests fail before implementing.
