# Tasks: Multi-hop NovaQL & Graph Analytics Rollups

**Input**: Design documents from `/specs/046-multihop-novaql-rollups/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by this project's constitution (every feature names ≥1 safety invariant; Vitest
projects `unit` / `integration` / `invariants`). Test tasks are included below and are not optional.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of
each story. US1 (the multi-hop primitive) is the only hard prerequisite; US2/US3/US4 each compose it.

## Safety invariants this epic proves

These named invariants are the constitution-mandated safety guarantees; each maps to one or more
invariant test tasks below:

- **INV-CYCLE-TERMINATION** — a transitive traversal over an edge type containing a cycle terminates,
  visits each reachable node at most once, and includes each node in the result exactly once (FR-004,
  FR-017, SC-003; diamond fan-in counted once). Proven by T015, T028, T040.
- **INV-WORKSPACE-ISOLATION** — no node, edge, or aggregate from another `workspace_id` is ever
  reached or counted at any hop, not just the first (FR-006, SC-005). Proven by T016, T053.
- **INV-NO-500-ON-BAD-INPUT** — every malformed multi-hop query (negative/zero depth, unknown edge
  type, sum over non-numeric, unparseable syntax, exceeded cost guard) returns a machine-readable error
  code (parse errors carry line/col) inside `{ data, meta }` and never a 500 (FR-008, FR-009, SC-004,
  SC-010). Proven by T017, T052.
- **INV-FORECAST-MONOTONE-DETERMINISTIC** — for every Sprint forecast P85 ≥ P50, and re-running with a
  fixed seed and identical inputs yields byte-identical P50/P85 figures (FR-026, FR-027, SC-008).
  Proven by T046.
- **INV-READ-ONLY-APPEND-PRESERVED** — derived roll-ups (Goal progress, workload sums, sprint
  burndown) are read-time computations that never overwrite stored `Goal.progress` or any node and
  never UPDATE/DELETE history (FR-031). Proven by T029.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4) or shared (Setup/Foundational/Polish)
- All paths are absolute under the NovaFlow monorepo root `/Users/fwinfotech/NovaFlow`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the one new package and the AST/contract shapes every story depends on.

- [ ] T001 Scaffold new package `@novaflow/rollups`: create `packages/rollups/package.json`
  (name `@novaflow/rollups`, deps on `@novaflow/novaql`, `@novaflow/graph-core`,
  `@novaflow/forecasting`, `@novaflow/temporal`, `@novaflow/database`), `packages/rollups/tsconfig.json`
  (extends repo base, strict + `noUncheckedIndexedAccess`), and `packages/rollups/vitest.config.ts`
  wiring the `unit`/`integration`/`invariants` projects.
- [ ] T002 [P] Create empty barrel `packages/rollups/src/index.ts` and register the package in the
  root `pnpm-workspace.yaml` / Turborepo pipeline so `pnpm -F @novaflow/rollups test` resolves.
- [ ] T003 [P] Add the multi-hop result/DTO contract notes to
  `specs/046-multihop-novaql-rollups/contracts/` (one markdown per new route:
  `goal-progress.md`, `workload.md`, `sprint.md`) describing the `{ data, meta }` shapes
  (GoalProgress, WorkloadRow, SprintSummary/Burndown/Forecast) the executor and routes must honor.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Cross-cutting AST, cost-guard, and node-type registration that BOTH the primitive and the
consumer stories require. No user story work can begin until this phase is complete.

**⚠️ CRITICAL**: Blocks all of US1–US4.

- [ ] T004 [P] [Foundational] Extend the NovaQL AST in `packages/novaql/src/ast.ts`: add to
  `Traversal` the fields `direction: 'out' | 'in'` (default `'out'`), `recursive: boolean`, and
  `depth?: number`; confirm `Aggregate` (`count` | `sum`, `field?`, `by?`) is reachable after a
  traversal (post-traversal aggregate).
- [ ] T005 [P] [Foundational] Add the traversal **cost guard** in new file
  `packages/novaql/src/cost-guard.ts`: export the documented default max depth (`32`), a visited-node
  cap, and a typed `TraversalLimitError` (machine-readable code) thrown when either is exceeded
  (FR-009, SC-010).
- [ ] T006 [Foundational] Register the new **Sprint** node type in
  `packages/graph-core/src/domain/node-types.ts`: add a `Sprint` definition to `SYSTEM_NODE_TYPES`
  carrying `name` (string), `start` (date), `end` (date); leave `Goal.progress` in place as a
  legacy/derived field (no DDL, additive registry entry) (FR-023).
- [ ] T007 [P] [Foundational] Unit test the Sprint registration in
  `packages/graph-core/src/domain/node-types.unit.test.ts`: assert `Sprint` resolves from the registry
  with `name`/`start`/`end` schema and that existing types are unchanged.

**Checkpoint**: AST/cost-guard/registry ready — primitive and consumers can begin.

---

## Phase 3: User Story 1 - Recursive traversal & traverse-then-aggregate (Priority: P1) 🎯 MVP

**Goal**: Extend the closed NovaQL grammar + executor with recursive (transitive) traversal, reverse
direction, optional depth bound, and traverse-then-aggregate, served over `POST /v1/query`.

**Independent Test**: Issue a NovaQL string with a recursive reverse traversal followed by an aggregate
through `POST /v1/query` against a seeded multi-level graph; assert the node set / aggregate rows match
the hand-computed transitive answer.

### Tests for User Story 1 (write FIRST, ensure they FAIL before implementation)

- [ ] T008 [P] [US1] Lexer unit tests for new tokens (reverse `<-`, recursion `*`, `depth(n)` per the
  chosen syntax) in `packages/novaql/src/lexer.unit.test.ts`.
- [ ] T009 [P] [US1] Parser unit tests for recursive/reverse traversal + depth bound, and for
  post-traversal aggregate, in `packages/novaql/src/parser.unit.test.ts`; include negative/zero depth,
  unknown-edge-type, and aggregate-over-non-numeric producing `ParseError`/validation with line/col
  (parser-error cases also added to `packages/novaql/src/parser-errors.invariant.test.ts`).
- [ ] T010 [P] [US1] Planner unit tests for the recursive-CTE SQL emission (workspace-pinned seed +
  recursive join, soft-delete exclusion, depth/visited cap, post-traversal `count`/`sum`/`group by`)
  in `packages/novaql/src/planner.unit.test.ts`.
- [ ] T011 [P] [US1] Executor integration test (DB-backed, skips when `TEST_DATABASE_URL` unset) for
  recursive reverse traverse-then-aggregate over a seeded multi-level graph in
  `packages/novaql/src/executor.integration.test.ts` (Acceptance 1, 2, 4).
- [ ] T012 [P] [US1] Route integration test for multi-hop over `POST /v1/query` (happy path + result
  shapes `nodes` vs `aggregate`) in `apps/sync-server/src/routes.integration.test.ts`.

### Implementation for User Story 1

- [ ] T013 [US1] Add reverse/recursion/depth tokens to `packages/novaql/src/token.ts` and
  `packages/novaql/src/lexer.ts` (makes T008 pass).
- [ ] T014 [US1] Parse recursive + reverse traversal and the optional `depth(n)` bound in
  `packages/novaql/src/parser.ts`; emit `ParseError(line,col)` on malformed syntax and validation
  errors on negative/zero depth, unknown edge type, and aggregate over a non-numeric field (FR-001,
  FR-002, FR-003, FR-008; makes T009 pass).
- [ ] T015 [US1] Emit recursive-CTE SQL in `packages/novaql/src/planner.ts`: seed pinned to
  `workspace_id = $1`, recursive `UNION` join over `edges` honoring `direction`, a visited set so each
  node is produced once (cycle-safe, diamond counted once), `deleted` excluded, depth/visited cap from
  `cost-guard.ts`, and a post-traversal aggregate (`count`/`sum <field>`/`group by <field>`) over the
  traversed set; all field names/values stay parameter-bound, never interpolated (FR-001, FR-004,
  FR-005, FR-006, FR-007, FR-009).
- [ ] T016 [US1] Replace the per-hop in-app loop in `packages/novaql/src/executor.ts:traverse` with a
  single planned recursive CTE; preserve the `NodesResult` | `AggregateResult` shapes and deterministic
  ordering (FR-010, FR-011); throw `TraversalLimitError` when the guard trips.
- [ ] T017 [US1] Map `ParseError` / `ValidationFailedError` / `TraversalLimitError` to machine-readable
  error codes (with line/col for parse errors) in the `POST /v1/query` handler via the existing error
  mapper in `apps/sync-server/src/routes.ts` + `apps/sync-server/src/errors.ts`; never a 500 (FR-008,
  FR-009).

### Invariant tests for User Story 1 (safety guarantees)

- [ ] T018 [P] [US1] **INV-CYCLE-TERMINATION**: cycle in the recursed edge type terminates, each node
  visited/counted once, diamond fan-in counted once — new
  `packages/novaql/src/traversal-cycle.invariant.test.ts` (FR-004, SC-003; Acceptance 3).
- [ ] T019 [P] [US1] **INV-WORKSPACE-ISOLATION**: seed a cross-workspace edge; assert 0 foreign nodes
  reached or aggregated across every hop — new
  `packages/novaql/src/traversal-tenant.invariant.test.ts` (FR-006, SC-005; Acceptance 6).
- [ ] T020 [P] [US1] **INV-NO-500-ON-BAD-INPUT**: a corpus of malformed multi-hop queries through
  `POST /v1/query` yields typed codes (line/col where applicable) and 0 × 500, including
  cost-guard-exceeded — extend `apps/sync-server/src/api-error.invariant.test.ts` (FR-008, FR-009,
  SC-004, SC-010; Acceptance 5).

**Checkpoint**: US1 is fully functional and independently testable — the MVP primitive is shippable.

---

## Phase 4: User Story 2 - Goal / OKR roll-up as a derived value (Priority: P2)

**Goal**: Compute `Goal.progress` as a derived downstream roll-up over transitive `part_of`/`child_of`
children (leaf-completion fraction), cycle-safe and explainable, exposed read-only.

**Independent Test**: Build a Goal tree with a known mix of done/not-done leaves, request the Goal's
derived progress, assert it equals the computed roll-up fraction.

### Tests for User Story 2 (write FIRST)

- [ ] T021 [P] [US2] Unit tests for roll-up fraction math, no-children default (0% / own status, no
  divide-by-zero), nested-goal propagation, and explainability (contributing complete/total ids) in
  `packages/rollups/src/goal-progress.unit.test.ts` (FR-013, FR-014, FR-015, FR-016).
- [ ] T022 [P] [US2] Route integration test for `GET /v1/goals/:id/progress` (happy + no-children +
  explainability payload) in `apps/sync-server/src/routes.integration.test.ts`.

### Implementation for User Story 2

- [ ] T023 [US2] Implement derived Goal progress in `packages/rollups/src/goal-progress.ts`: compose
  the US1 recursive `part_of`/`child_of` traversal, compute the fraction of transitive **leaf** work
  items with `status = done` (leaf = non-Goal/non-Sprint), return `{ fraction, completeCount,
  totalCount, contributingNodeIds }`; handle the no-children default (FR-012, FR-013, FR-014, FR-015,
  FR-016).
- [ ] T024 [US2] Export `goalProgress` from `packages/rollups/src/index.ts`.
- [ ] T025 [US2] Add read-only route `GET /v1/goals/:id/progress` in
  `apps/sync-server/src/routes.ts` behind `requirePrincipal` + the existing `PolicyService`
  authorization (roll-up must not reveal nodes the principal cannot read), returning via `envelope()`
  (FR-030, FR-031).
- [ ] T026 [P] [US2] Add typed client method `goalProgress(id)` to `packages/api-client/src/client.ts`
  and `GoalProgress` DTO to `packages/api-client/src/types.ts`.
- [ ] T027 [P] [US2] Add the goal-progress view selector (progress bar + contributing-nodes view model)
  in `packages/view-blocks/src/goal-progress.ts` and export it from
  `packages/view-blocks/src/index.ts`; unit test in
  `packages/view-blocks/src/goal-progress.unit.test.ts`.

### Invariant tests for User Story 2

- [ ] T028 [P] [US2] **INV-CYCLE-TERMINATION** (goal scope): a `part_of`/`child_of` cycle (incl. a
  self-`part_of` Goal) terminates and counts each leaf once — new
  `packages/rollups/src/rollup-cycle.invariant.test.ts` (FR-017; Acceptance 4).
- [ ] T029 [P] [US2] **INV-READ-ONLY-APPEND-PRESERVED**: requesting derived progress performs no
  UPDATE/DELETE and never overwrites stored `Goal.progress` — assert via op-log/no-write check in
  `packages/rollups/src/rollup-cycle.invariant.test.ts` (or a sibling `rollup-readonly.invariant.test.ts`)
  (FR-031).

### Web surface for User Story 2

- [ ] T030 [P] [US2] Thin React `goal-progress.tsx` (derived bar + explainability) consuming the read
  API in `apps/web/src/components/goal-progress.tsx`; component unit test in
  `apps/web/src/components/goal-progress.unit.test.tsx`.

**Checkpoint**: US1 + US2 work independently.

---

## Phase 5: User Story 3 - Workload / capacity board (Priority: P2)

**Goal**: Per-Person (or Team) workload roll-up via reverse `assigned_to` → `sum estimate group by`,
reporting summed estimate + item count, scopable to a team and sortable by total.

**Independent Test**: Seed several People and Tasks with `assigned_to` edges and varying `estimate`,
request the workload rollup, assert each person's summed estimate and item count match.

### Tests for User Story 3 (write FIRST)

- [ ] T031 [P] [US3] Unit tests for summed estimate + item count, missing-`estimate` rule (contributes
  0, still counted), person-with-no-work rule, and team scoping in
  `packages/rollups/src/workload-board.unit.test.ts` (FR-019, FR-020, FR-021, FR-022).
- [ ] T032 [P] [US3] Route integration test for `GET /v1/workload` (per-person totals, optional
  `?team=` scope, sort) in `apps/sync-server/src/routes.integration.test.ts`.

### Implementation for User Story 3

- [ ] T033 [US3] Implement the workload board in `packages/rollups/src/workload-board.ts`: compose the
  US1 reverse `assigned_to` traversal + `sum estimate group by` person/team, return rows
  `{ groupId, totalEstimate, itemCount }`, apply the missing-estimate and no-work documented rules, and
  support team scope + sort by total (FR-018, FR-019, FR-020, FR-021, FR-022).
- [ ] T034 [US3] Export `workloadBoard` from `packages/rollups/src/index.ts`.
- [ ] T035 [US3] Add read-only route `GET /v1/workload` (optional `?team=` and `?sort=`) in
  `apps/sync-server/src/routes.ts` behind `requirePrincipal` + `PolicyService`, returning via
  `envelope()` (FR-030).
- [ ] T036 [P] [US3] Add client method `workload(scope?)` to `packages/api-client/src/client.ts` and
  `WorkloadRow` DTO to `packages/api-client/src/types.ts`.
- [ ] T037 [P] [US3] Add the capacity view selector (rows → sortable view model) in
  `packages/view-blocks/src/capacity.ts` and export from `packages/view-blocks/src/index.ts`; unit test
  in `packages/view-blocks/src/capacity.unit.test.ts`.

### Web surface for User Story 3

- [ ] T038 [P] [US3] Thin React `capacity-board.tsx` (sortable workload board) consuming the read API in
  `apps/web/src/components/capacity-board.tsx`; component unit test in
  `apps/web/src/components/capacity-board.unit.test.tsx`.

**Checkpoint**: US1 + US2 + US3 work independently.

---

## Phase 6: User Story 4 - Sprints / Iterations with burndown + Monte-Carlo forecast (Priority: P3)

**Goal**: Sprint summary (members/complete/remaining/remaining-estimate) via membership traversal,
auto burndown from the temporal record, and a deterministic Monte-Carlo P50/P85 "finish K of N"
forecast that narrates `packages/forecasting` `monteCarloCompletion`.

**Independent Test**: Create a Sprint with N member Tasks (known done/remaining + estimates), request
the dashboard, assert burndown points and the P50/P85 "finish X of N" figures match the engine output
for a fixed seed.

### Tests for User Story 4 (write FIRST)

- [ ] T039 [P] [US4] Unit tests for sprint summary counts (total/complete/remaining + remaining-estimate
  sum), burndown series ordering (start→end/today), forecast narration "finish K of N", and the
  insufficient-throughput flagged result in `packages/rollups/src/sprint.unit.test.ts` (FR-024, FR-025,
  FR-026, FR-029).
- [ ] T040 [P] [US4] Route integration test for `GET /v1/sprints/:id` (summary | burndown | forecast,
  and re-summary after a membership change) in `apps/sync-server/src/routes.integration.test.ts`
  (FR-028; Acceptance 5).

### Implementation for User Story 4

- [ ] T041 [US4] Implement sprint summary + burndown in `packages/rollups/src/sprint.ts`: compose the
  US1 membership traversal (Task `part_of` Sprint) for total/complete/remaining counts and
  remaining-estimate sum, and derive the ordered burndown series by reading the append-only history via
  `@novaflow/temporal` (`packages/temporal/src/temporal-service.ts`) — no hand-maintained points
  (FR-024, FR-025, FR-028).
- [ ] T042 [US4] Implement the Monte-Carlo forecast narration in `packages/rollups/src/sprint.ts`:
  feed remaining count + throughput history into `monteCarloCompletion` from
  `packages/forecasting/src/forecast.ts`, return P50/P85 "finish K of N" with a fixed seed; flag an
  insufficient-data result when throughput history is empty (FR-026, FR-027, FR-029).
- [ ] T043 [US4] Export `sprintSummary` / `sprintBurndown` / `sprintForecast` from
  `packages/rollups/src/index.ts`.
- [ ] T044 [US4] Add read-only route `GET /v1/sprints/:id` (summary | burndown | forecast view via
  query param) in `apps/sync-server/src/routes.ts` behind `requirePrincipal` + `PolicyService`,
  returning via `envelope()` (FR-030).
- [ ] T045 [P] [US4] Add client method `sprint(id)` to `packages/api-client/src/client.ts` and
  `SprintSummary` / `SprintBurndown` / `SprintForecast` DTOs to `packages/api-client/src/types.ts`.
- [ ] T046 [P] [US4] Add the burndown view selector (series + forecast badge view model) in
  `packages/view-blocks/src/burndown.ts` and export from `packages/view-blocks/src/index.ts`; unit test
  in `packages/view-blocks/src/burndown.unit.test.ts`.

### Invariant test for User Story 4

- [ ] T047 [P] [US4] **INV-FORECAST-MONOTONE-DETERMINISTIC**: P85 ≥ P50 for every forecast, and
  identical inputs + fixed seed yield byte-identical P50/P85 — new
  `packages/rollups/src/sprint-forecast.invariant.test.ts` (FR-026, FR-027, SC-008; Acceptance 2, 3).

### Web surface for User Story 4

- [ ] T048 [P] [US4] Thin React `sprint-dashboard.tsx` (burndown chart + "P85 finish K of N" badge)
  consuming the read API in `apps/web/src/components/sprint-dashboard.tsx`; component unit test in
  `apps/web/src/components/sprint-dashboard.unit.test.tsx`.

**Checkpoint**: All four user stories are independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Mobile reuse, cross-story isolation/error coverage, docs, and quickstart validation.

- [ ] T049 [P] [Polish] Reuse the `view-blocks` capacity / goal-progress / burndown selectors for
  mobile read surfaces in `apps/mobile/src/selectors/` (add `rollups.ts` re-exporting/adapting the
  shared selectors) with a unit test `apps/mobile/src/selectors/rollups.unit.test.ts`.
- [ ] T050 [Polish] Author `specs/046-multihop-novaql-rollups/quickstart.md`: end-to-end walkthrough
  seeding a graph and exercising multi-hop query + all three roll-up routes; then run it to validate.
- [ ] T051 [P] [Polish] Cross-story isolation invariant sweep: assert every new roll-up route
  (`/v1/goals/:id/progress`, `/v1/workload`, `/v1/sprints/:id`) never returns a cross-`workspace_id`
  node — extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (FR-006, FR-030, SC-005).
- [ ] T052 [P] [Polish] Extend `apps/sync-server/src/api-error.invariant.test.ts` with bad-input cases
  for the three new roll-up routes (unknown id, malformed scope) → typed codes, 0 × 500 (FR-008).
- [ ] T053 [P] [Polish] Update epic docs: mark the multi-hop NovaQL + roll-up items resolved in
  `docs/PRODUCT-GAP-ANALYSIS.md` and document the chosen multi-hop syntax + default depth (32) in the
  NovaQL section.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1, T001–T003)**: No dependencies — start immediately.
- **Foundational (Phase 2, T004–T007)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3, T008–T020)**: Depends on Foundational. **Hard prerequisite for US2/US3/US4**
  (they compose the primitive).
- **User Story 2 (Phase 4)**, **User Story 3 (Phase 5)**, **User Story 4 (Phase 6)**: Each depends on
  US1. Once US1 is merged they can proceed in parallel (independent files/packages).
- **Polish (Phase 7)**: Depends on the user stories whose surfaces it touches (T049/T051/T052 after all
  three consumer stories; T050/T053 after US1 + the consumers they document).

### User Story Dependencies

- **US1 (P1)**: After Foundational. No dependency on other stories. MVP.
- **US2 (P2)**: After US1 (uses recursive `part_of`/`child_of` + aggregate). Independently testable.
- **US3 (P2)**: After US1 (uses reverse `assigned_to` + group-by sum). Independent of US2.
- **US4 (P3)**: After US1 (membership traversal + aggregate) and reuses existing `@novaflow/forecasting`
  + `@novaflow/temporal`. Independent of US2/US3.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation.
- AST/token/lexer → parser → planner → executor → route → client/selector/web (in that order).
- Domain service (`packages/rollups`) before its route; route before client/selectors; selectors before
  web/mobile components.
- Invariant tests can be authored alongside their feature but must pass before the story is "done".

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel after T001.
- **Foundational**: T004 (ast), T005 (cost-guard), T007 (node-type test) are [P]; T006 (registry) feeds
  T007.
- **US1 tests**: T008–T012 all [P] (different files). Implementation T013→T014→T015→T016→T017 is largely
  sequential (same parser/planner/executor pipeline); T017 (server) can overlap once T016 lands.
  Invariant tests T018/T019/T020 are [P].
- **Across consumer stories**: Once US1 is merged, US2 (T021–T030), US3 (T031–T038), and US4
  (T039–T048) are independent and can be built by three developers in parallel — each lives in its own
  `packages/rollups/src/*.ts`, its own route block, and its own web component, touching shared files
  (`routes.ts`, `client.ts`, `types.ts`, `view-blocks/index.ts`) only at append points.
- **Per consumer story**: unit + integration tests [P]; client method + view selector + web component
  [P] once the service + route exist; invariant tests [P].
- **Polish**: T049/T051/T052/T053 are [P]; T050 (quickstart) runs after the routes it exercises exist.
