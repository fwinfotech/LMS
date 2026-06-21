# Tasks: Web Insights — Forecasting & Cycle-Time Dashboard

**Feature Branch**: `031-web-insights`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/031-web-insights/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **FORECAST** —
the derived backlog / throughput / cycle-time inputs are correct, and the Monte Carlo forecast over them is
reproducible (seeded) and monotonic (P85 ≥ P50) — in `apps/web/src/lib/insights.invariant.test.ts`
(constitution Principles I & X).

**Organization**: Tasks are grouped by user story so each could be implemented, tested, and shipped
independently. US1 (the forecast) is the MVP; US2 (cycle time + throughput) hangs off the same view and the
same data fetch. Every task is checked complete because the feature is built and merged to `main`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Make the browser-safe forecasting engine reachable from the web app and confirm the baseline
is green before adding the view. No new package, no backend, no migration.

- [x] T001 Verify the baseline gate is green before changes: `pnpm turbo run typecheck lint build` plus the
  Vitest `unit` + `integration` + `invariants` projects, confirming `apps/web` and `packages/forecasting`
  are passing.
- [x] T002 Add `"@novaflow/forecasting": "workspace:*"` to the `dependencies` of
  `apps/web/package.json` (and update `pnpm-lock.yaml` via `pnpm install`) so the web app can import the
  Monte Carlo / cycle-time engine. (FR-005, FR-007.)
- [x] T003 [P] Confirm the reuse surfaces exist and read their signatures (no edits): `monteCarloCompletion`
  / `cycleTimeStats` / the `Forecast` type in `packages/forecasting/src/forecast.ts`; the `GraphNode` type
  from `@novaflow/api-client`; the workspace-scoped `useNodes('tasks')` hook in
  `apps/web/src/hooks/use-nodes.ts`; and the `Loading` / `ErrorBanner` components in
  `apps/web/src/components/status.tsx`.

**Checkpoint**: The web app can import the forecasting engine; the baseline is green.

---

## Phase 2: Foundational (Pure Derivations + Named Invariant)

**Purpose**: Add the pure graph→analytics derivations and prove them with the named safety invariant BEFORE
any presentation work. The view (both user stories) depends entirely on these functions, so they are the
shared foundation.

**⚠️ CRITICAL**: `InsightsView` cannot render until `backlogCount`, `throughputByPeriod`, and `cycleTimes`
exist and are proven correct.

### Tests for the foundation ⚠️ (written FIRST, must FAIL before implementation)

- [x] T004 **NAMED SAFETY INVARIANT — "FORECAST"**: add `apps/web/src/lib/insights.invariant.test.ts`
  asserting (a) `backlogCount` counts only not-done, not-deleted tasks (a fixture of one open, one
  in_progress, one done, and one deleted-open task → backlog 2); (b) `throughputByPeriod` buckets
  completions per weekly window most-recent-last (dated fixture → the exact expected series); (c)
  `cycleTimes` returns each done task's created→updated span in days, skipping non-done tasks; and (d) the
  Monte Carlo forecast over a ≥10-period sample is reproducible with a seeded `mulberry32` RNG and monotonic
  (`p85 ≥ p50`). (FR-003, FR-004, FR-007, FR-010, FR-011, FR-013; SC-003, SC-004; Principles I & X.)

### Implementation for the foundation

- [x] T005 Create `apps/web/src/lib/insights.ts` with three pure, dependency-free derivations over
  `readonly GraphNode[]`:
  - `backlogCount(tasks, doneStatus='done')` → count of tasks where `properties.status !== doneStatus` AND
    `deleted === null` (FR-003);
  - `throughputByPeriod(tasks, { periods, now, periodMs?, doneStatus? })` → completions per window (default
    weekly), oldest-first / most-recent-last, approximating completion by the task's `updated` time and
    excluding future-dated (`ago < 0`) and out-of-horizon windows (FR-004, FR-010);
  - `cycleTimes(tasks, doneStatus='done')` → `updated − created` in days for each done task, skipping tasks
    whose timestamps fail `Date.parse` or where `updated < created` (FR-007, FR-011).
  Keep randomness out of this module entirely (FR-013).

**Checkpoint**: The derivations exist, are pure, and the FORECAST invariant is green.

---

## Phase 3: User Story 1 - Probabilistic delivery forecast (Priority: P1) 🎯 MVP

**Goal**: Render an Insights view whose Forecast panel shows the current backlog and a Monte Carlo P50/P85
completion estimate in weeks, with a graceful fallback when history is too thin — surfacing PRD §1's
headline analytic for the first time.

**Independent Test**: Seed a workspace with twelve weekly completions and two open tasks, open `/insights`,
and confirm `backlog: 2 tasks` plus a P50 and a P85 each labelled "weeks"; with no completions, confirm the
graceful message renders.

### Tests for User Story 1 ⚠️ (written FIRST, must FAIL before implementation)

- [x] T006 [US1] Add `apps/web/src/components/insights-view.unit.test.tsx` (jsdom): mounting `InsightsView`
  via `RuntimeProvider` + `testRuntime(nodes)` with twelve weekly `done` tasks and two `open` tasks shows
  `backlog: 2 tasks` and exactly two "weeks" labels (the P50 and P85 captions). (FR-003, FR-005; SC-001.)
- [x] T007 [US1] Extend `insights-view.unit.test.tsx`: with only `open`/`in_progress` tasks (no
  completions), the view renders the graceful "Not enough completed-task history…" forecast message and
  does not crash. (FR-006; SC-002.)

### Implementation for User Story 1

- [x] T008 [US1] Create `apps/web/src/components/insights-view.tsx`: `InsightsView({ now = Date.now() })`
  reads `useNodes('tasks')`, renders `Loading` while in flight and `ErrorBanner` on error (FR-012), computes
  `backlogCount` and a 12-period `throughputByPeriod`, then calls `monteCarloCompletion({ backlog,
  throughputSamples })` inside a `try/catch` — rendering the Forecast panel's `backlog` line and P50/P85
  (weeks) on success, or the graceful message on the thrown `ValidationFailedError` (FR-005, FR-006).
- [x] T009 [US1] Run the US1 component tests (T006–T007) green; confirm the FORECAST invariant (T004) and
  the baseline gate stay green.

**Checkpoint**: The Forecast panel is live — the product surfaces a probabilistic completion estimate from
the live task graph for the first time. This is the MVP.

---

## Phase 4: User Story 2 - Cycle-time percentiles & recent throughput (Priority: P2)

**Goal**: Add the Cycle time and Throughput panels to the same view — P50/P85/P95 cycle time in days (with
an empty state) and a 12-week completion sparkline — reusing the same data fetch and derivations.

**Independent Test**: Seed done tasks with known created→updated spans, open `/insights`, and confirm the
Cycle time panel shows P50/P85/P95 in days and the Throughput panel renders a 12-bar sparkline tracking
weekly completions; with no done tasks, the Cycle time panel shows "No completed tasks yet."

### Implementation for User Story 2

- [x] T010 [US2] In `apps/web/src/components/insights-view.tsx`, add the **Cycle time** panel: compute
  `cycleTimes(tasks)` and, when non-empty, `cycleTimeStats(...)` from `@novaflow/forecasting`; render
  P50/P85/P95 to one decimal place captioned "days", or the empty state "No completed tasks yet." when no
  task is done. (FR-007, FR-008.)
- [x] T011 [US2] In the same view, add the **Throughput (last 12 weeks)** panel: render the 12 throughput
  samples as a bar sparkline, oldest-first / most-recent-last, each bar's height normalised against
  `maxThroughput = Math.max(1, ...samples)` with a 2px minimum so an all-zero history cannot divide by zero.
  (FR-009; SC-002.)
- [x] T012 [US2] Confirm the existing component tests still pass and the baseline gate stays green (the
  cycle-time and throughput derivations are already covered by the FORECAST invariant T004).

**Checkpoint**: All three panels render with their thin-data fallbacks — the full PRD §1 delivery-analytics
dashboard is visible.

---

## Phase 5: Wiring & Cross-Cutting Concerns

**Purpose**: Make the view reachable and confirm the whole gate end-to-end.

- [x] T013 Edit `apps/web/src/components/app-shell.tsx`: import `InsightsView`, add `['/insights',
  'Insights']` to the `NAV` array, and register `<Route path="/insights" element={<InsightsView />} />`,
  consistent with the existing view routes. (FR-001.)
- [x] T014 Confirm every Insights surface degrades gracefully and none blank-screens: loading indicator,
  error banner, thin-forecast message, "No completed tasks yet.", and the all-zero throughput sparkline.
  (FR-006, FR-008, FR-009, FR-012; SC-002, Principle IX.)
- [x] T015 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects. Gate green (per the feature commit: 54 tasks, 162 unit/integration,
  100 invariants; this feature adds 2 component + 4 invariant assertions).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the dependency add (T002) gates the imports.
- **Foundational (Phase 2)**: Depends on Setup. The pure derivations (T005) and their FORECAST invariant
  (T004) BLOCK the view; nothing renders until they exist and are proven correct.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (`backlogCount`, `throughputByPeriod`, and
  the engine import).
- **User Story 2 (Phase 4, P2)**: Depends on Foundational (`cycleTimes`) and shares the
  `insights-view.tsx` file with US1, so its panels are added after US1's panel exists (same file → serialize).
- **Wiring (Phase 5)**: Depends on the `InsightsView` component existing.

### Within Each User Story

- The FORECAST invariant (T004) is written FIRST and must FAIL before the derivations (T005) land.
- US1 component tests (T006–T007) are written before the view implementation (T008).
- US1 and US2 both edit `apps/web/src/components/insights-view.tsx` — they are serialized against each
  other (US1's panel first, then US2 adds the cycle-time and throughput panels).

### Parallel Opportunities

- **Setup**: T003 (read-only signature confirmation) runs alongside the dependency add (T002).
- The pure derivations module (`lib/insights.ts` + its invariant) is independent of the app-shell wiring
  (`app-shell.tsx`), so T013 could be staged in parallel with the foundation — but the route only resolves
  once `InsightsView` exists.

---

## Named Safety Invariant

**FORECAST** (`apps/web/src/lib/insights.invariant.test.ts`): the derived backlog / throughput /
cycle-time inputs are correct against fixtures, and the Monte Carlo forecast over them is reproducible
(seeded with `mulberry32`) and monotonic (P85 ≥ P50). A forecast that jumps around or inverts its
percentiles can't be trusted for planning. (Constitution Principles I & X.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO backend endpoint, and NO new persistence logic; all
  analytics are derived client-side from the already-fetched task graph.
- The `@novaflow/forecasting` engine is reused unchanged; this slice is its missing presentation surface.
- **Deferred (flagged in the feature commit)**: the scheduling / critical-path dashboard needs a
  `GET /v1/edges` list endpoint to read the dependency graph (the CPM package is browser-safe and ready) —
  a separate backend follow-up, later delivered as `040-graph-edge-api`. Out of scope here.
