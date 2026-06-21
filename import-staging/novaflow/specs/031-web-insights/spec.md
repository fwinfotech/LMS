# Feature Specification: Web Insights — Forecasting & Cycle-Time Dashboard

**Feature Branch**: `031-web-insights`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Forecasting + cycle-time insights dashboard (PRD §1 delivery analytics). Surface, in the web app, a Monte Carlo completion forecast (P50/P85), cycle-time percentiles (P50/P85/P95), and a 12-week throughput sparkline — all derived client-side from the task graph over the browser-safe `@novaflow/forecasting` package. Closes the gap-analysis caveat 'no forecasting dashboard.'"

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's PRD §1 promises delivery analytics — "when will this be done?" answered probabilistically,
  not with a single false-precision date. The forecasting engine (@novaflow/forecasting) and its Monte
  Carlo / cycle-time math already existed and were gate-green, but nothing in the product surfaced them:
  the web app had no analytics view at all. This feature is the thin, browser-safe presentation slice
  that turns that engine into a visible dashboard, deriving its inputs from the task graph the SPA
  already fetches. It is one independently shippable surface; the deeper scheduling / critical-path
  dashboard was deliberately deferred (it needs an edge-list read endpoint that did not yet exist).
-->

### User Story 1 - See a probabilistic delivery forecast for the backlog (Priority: P1)

A workspace member wants to know roughly how long the remaining work will take, expressed as a range
rather than a single date. They open the Insights view; the app reads the workspace's task nodes, counts
the open backlog, derives a 12-week empirical throughput history from completed tasks, and runs a Monte
Carlo simulation over it, showing P50 and P85 completion estimates in weeks alongside the current backlog
count.

**Why this priority**: This is the headline of PRD §1 delivery analytics and the explicit close of the
gap-analysis caveat "no forecasting dashboard." The forecasting engine was already built and trusted
(its own invariant suite is green) but completely unsurfaced; this is the smallest change that makes the
product's flagship analytics promise visible. Cycle time and throughput (Story 2) hang off the same view
and data fetch.

**Independent Test**: Seed a workspace with twelve completed tasks (one per week across twelve weeks) and
two open tasks, open `/insights`, and confirm the Forecast panel shows `backlog: 2 tasks` and renders a
P50 and a P85 estimate each labelled in weeks. Delivers value on its own: a member gets a probabilistic
completion range from the live task graph with no backend change.

**Acceptance Scenarios**:

1. **Given** a workspace whose tasks include at least ten weekly windows with completions and two
   not-done tasks, **When** the member opens the Insights view, **Then** the Forecast panel shows
   `backlog: 2 tasks` and a P50 and a P85 number, each captioned "weeks".
2. **Given** a workspace with completed tasks but too little history (no completions, or fewer than ten
   throughput periods to sample), **When** the member opens the Insights view, **Then** the Forecast
   panel shows the graceful message "Not enough completed-task history to forecast yet (needs weeks with
   completions)." instead of numbers — never a crash or a blank panel.
3. **Given** the same workspace and the same seeded inputs, **When** the forecast is computed twice over
   the same throughput samples, **Then** it is reproducible (a seeded run yields identical P50/P85) and
   monotonic (P85 ≥ P50) — proven by the named FORECAST invariant.
4. **Given** the task list is still loading, **When** the member opens the Insights view, **Then** a
   loading indicator ("Loading insights…") is shown; **Given** the list fetch errors, **Then** an error
   banner is rendered, not a blank screen.

---

### User Story 2 - Read cycle-time percentiles and recent throughput (Priority: P2)

A workspace member wants to understand delivery flow: how long completed tasks typically take end to end,
and whether recent throughput is rising or falling. The same Insights view shows a Cycle time panel with
P50 / P85 / P95 in days (derived from each done task's created→updated span) and a Throughput panel with a
12-week bar sparkline of completions per week.

**Why this priority**: These are the supporting metrics of PRD §1 and reuse the exact same data fetch and
derivations as the forecast (cycle times feed nothing new; throughput is the forecast's own input,
re-displayed). High value, near-zero marginal cost once Story 1's view and data plumbing exist, hence P2.

**Independent Test**: Seed a workspace with done tasks spanning known created→updated intervals, open
`/insights`, and confirm the Cycle time panel shows P50/P85/P95 values in days and the Throughput panel
renders a 12-bar sparkline whose heights track per-week completion counts.

**Acceptance Scenarios**:

1. **Given** a workspace with at least one completed task, **When** the member opens the Insights view,
   **Then** the Cycle time panel shows P50, P85 and P95 values rendered to one decimal place and captioned
   "days".
2. **Given** a workspace with no completed tasks, **When** the member opens the Insights view, **Then** the
   Cycle time panel shows the empty state "No completed tasks yet." rather than blank numbers.
3. **Given** a workspace with completions spread across the last twelve weeks, **When** the member opens
   the Insights view, **Then** the Throughput panel renders exactly twelve bars, oldest week first and
   most-recent week last, each bar's height proportional to that week's completion count.
4. **Given** a workspace with zero throughput in every week, **When** the Throughput panel renders, **Then**
   the bars degrade to a minimum visible height (no divide-by-zero), not an error.

---

### Edge Cases

- **Thin history**: fewer than ten throughput periods with completions makes the Monte Carlo engine throw;
  the view catches it and shows the graceful "not enough history" message rather than propagating an error.
- **No completed tasks at all**: backlog is shown, the forecast falls back to the graceful message, and the
  Cycle time panel shows "No completed tasks yet." — three independent, non-blank fallbacks.
- **Future-dated `updated` timestamps**: a completion whose `updated` is after `now` produces a negative
  "ago" and is excluded from the throughput buckets rather than counted in a negative window.
- **Unparseable / out-of-order timestamps**: a task whose `created`/`updated` fails `Date.parse`, or whose
  `updated` precedes its `created`, is skipped from cycle-time and throughput derivations, never producing
  a NaN or negative cycle time.
- **Soft-deleted tasks**: a task with a non-null `deleted` marker is excluded from the backlog count.
- **All-zero throughput sparkline**: the bar heights are normalised against `max(1, ...samples)` so an
  empty history does not divide by zero; bars fall back to a 2px minimum height.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The web app MUST provide an Insights view at the `/insights` route, reachable from the app
  shell's primary navigation as "Insights".
- **FR-002**: The Insights view MUST read the workspace's task nodes via the existing node-fetch hook
  (`useNodes('tasks')`) and derive all analytics client-side; it MUST add no new backend endpoint.
- **FR-003**: The view MUST compute and display the current backlog as the count of task nodes that are
  not in the done status AND not soft-deleted (`deleted === null`).
- **FR-004**: The view MUST derive an empirical 12-week throughput history — completions per weekly window,
  oldest window first and most-recent window last — from done tasks' `updated` timestamps.
- **FR-005**: The view MUST run a Monte Carlo completion forecast (`monteCarloCompletion` from
  `@novaflow/forecasting`) over the backlog and throughput history and display its P50 and P85 estimates
  in weeks.
- **FR-006**: When the forecast cannot be computed (the engine throws on insufficient history), the view
  MUST catch the error and render a graceful explanatory message instead — it MUST NOT crash or blank the
  panel.
- **FR-007**: The view MUST compute per-task cycle times in days (each done task's `updated − created`,
  only when both timestamps parse and are correctly ordered) and display the P50/P85/P95 percentiles
  (`cycleTimeStats` from `@novaflow/forecasting`) to one decimal place, captioned in days.
- **FR-008**: When there are no completed tasks, the Cycle time panel MUST show an explicit empty state
  rather than blank or NaN values.
- **FR-009**: The view MUST render a 12-bar throughput sparkline whose bar heights are normalised against
  `max(1, ...samples)` so an all-zero history does not divide by zero and bars keep a minimum visible
  height.
- **FR-010**: The throughput derivation MUST exclude completions whose computed time-ago is negative
  (future-dated `updated`) and MUST bucket only windows within the requested period count.
- **FR-011**: The cycle-time derivation MUST skip tasks whose `created` or `updated` fails to parse, or
  whose `updated` precedes its `created`, so no negative or NaN cycle time is produced.
- **FR-012**: While the task list is loading the view MUST show a loading indicator; on a fetch error it
  MUST render an error banner — it MUST NOT blank-screen.
- **FR-013**: All delivery-analytics derivations (`backlogCount`, `throughputByPeriod`, `cycleTimes`) MUST
  be pure functions of their inputs, with randomness confined to the Monte Carlo draw (seeded by the
  forecasting engine), so the same inputs always yield the same derived values.

### Key Entities *(include if feature involves data)*

- **GraphNode (task)**: a task node fetched from the `tasks` collection — identified by `id`, scoped by
  `workspaceId`, carrying `properties` (including `status`), `created` / `updated` ISO timestamps, and a
  `deleted` soft-delete marker. The sole input to every derivation; the type is imported from
  `@novaflow/api-client`.
- **Throughput sample series**: a `number[]` of length 12, completions per weekly window oldest-first /
  most-recent-last. Derived from done tasks' `updated` times; the empirical history sampled by the Monte
  Carlo forecast.
- **Forecast** (from `@novaflow/forecasting`): the Monte Carlo result — `p50`, `p85` (periods to burn down
  the backlog), `runs`, `samplesUsed`, and a `distribution` histogram. Only `p50`/`p85` are surfaced.
- **Cycle-time stats** (from `@novaflow/forecasting`): `p50`, `p85`, `p95` (days) and `count`, derived from
  the per-task created→updated spans.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace member can open `/insights` and, given sufficient history, see a probabilistic
  P50/P85 completion forecast for the live backlog in a single view, where previously the product surfaced
  no forecast at all (0% → available).
- **SC-002**: 100% of the dashboard's panels degrade gracefully on thin data — insufficient forecast
  history shows a worded message, no completed tasks shows "No completed tasks yet.", an all-zero
  throughput history renders bars without error — and 0% of these paths blank-screen or crash.
- **SC-003**: The forecast is reproducible and monotonic: the same throughput samples and seed produce
  identical P50/P85, and P85 ≥ P50 in 100% of runs (asserted by the named FORECAST invariant).
- **SC-004**: The backlog count and throughput buckets are correct against known fixtures: a fixture with
  two not-done / not-deleted tasks reports backlog 2; a fixture of dated completions buckets to the exact
  expected most-recent-last series (asserted by the invariant).
- **SC-005**: No backend endpoint, migration, or schema change is introduced — 100% of the analytics is
  derived client-side from the already-fetched task graph.

## Assumptions

- The forecasting math (`monteCarloCompletion`, `cycleTimeStats`, `percentile`) already exists in the
  browser-safe `@novaflow/forecasting` package (it depends only on `@novaflow/shared-kernel`) and is
  reused unchanged; this feature is its presentation surface, not new analytics math.
- Completion time is approximated by a task's `updated` timestamp and the done state is the `status`
  property equalling `'done'`; richer completion semantics (an explicit completed-at field, per-status
  history) are out of scope for v1.
- The throughput window is weekly and the horizon is the last 12 weeks; these are fixed in the view, not
  user-configurable in v1.
- The view reads only the `tasks` collection and only the current workspace's nodes (via the existing
  workspace-scoped `useNodes` cache key); cross-workspace or multi-collection analytics are out of scope.
- The scheduling / critical-path dashboard is deliberately deferred: it needs a `GET /v1/edges` list
  endpoint to read the dependency graph (the CPM package is browser-safe and ready). That edge-read
  endpoint is a separate backend follow-up (delivered later as `040-graph-edge-api`); it is explicitly out
  of scope here and flagged as such in the feature commit.
- Mobile (React Native) does not receive an insights surface in this feature; web is the target.
- Safety invariant guarding this feature: **FORECAST** — the derived backlog / throughput / cycle-time
  inputs are correct, and the Monte Carlo forecast over them is reproducible (seeded) and monotonic
  (P85 ≥ P50), proven by a named invariant test (constitution Principles I and X).
