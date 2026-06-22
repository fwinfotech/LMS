# Feature Specification: Living Critical Path (CPM) & Slip Risk

**Feature Branch**: `013-scheduling`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Living critical path (CPM) over the dependency graph plus slip risk. @novaflow/scheduling (pure): compute earliest/latest start/finish, slack, project duration and the critical set from tasks + precedences; map graph `depends_on` edges to precedence; and measure whether changing one task's estimate moves the project milestone. NovaFlow roadmap §013 (PRD §8.4); Constitution Art. I."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native: tasks are nodes and `depends_on` relationships are edges. A project's finish
  date is not a stored number — it is a derived property of the dependency graph and each task's estimate.
  This feature is the pure computation engine for that derived view: the Critical Path Method (CPM) over the
  task network. It answers two questions a planner constantly asks — "which tasks, if they slip, move the
  whole project?" (the critical path) and "if I raise this one estimate, does the milestone move?" (slip
  risk). It is a framework-agnostic domain package (`@novaflow/scheduling`) with no persistence, no HTTP, and
  no UI; downstream epics (a scheduling route, a CPM dashboard) consume it. Each slice below is independently
  testable against in-memory task/precedence inputs.
-->

### User Story 1 - Compute the critical path of a task network (Priority: P1)

A planner (or any internal client: a future scheduling route, a CPM dashboard) has a set of tasks, each with
a duration estimate, and a set of precedence constraints between them. They need the project's total
duration, each task's scheduling window (earliest/latest start and finish), each task's slack, and the set of
tasks that are *critical* — those whose any slip pushes the project finish. Without this, a project's finish
date and its risk-bearing tasks are unknowable; the dependency graph carries the structure but nothing turns
it into a schedule.

**Why this priority**: This is the core of the feature and a hard dependency of everything else here — slip
risk is defined in terms of the critical-path computation, and the graph-edge adapter exists only to feed it.
It is the smallest unit that delivers standalone value: given tasks and precedences, you get a full,
correct CPM schedule. NovaFlow roadmap §013 / PRD §8.4; Constitution Article I (the graph's derived
properties, computed not stored).

**Independent Test**: Pass an in-memory list of tasks (id + duration) and precedences
(predecessor → successor) to `criticalPath` and assert the returned project duration, per-task ES/EF/LS/LF,
per-task slack, and the critical set match a hand-computed schedule for a small DAG (e.g. two parallel
predecessors feeding one successor). Delivers value on its own: any caller can now schedule a task network.

**Acceptance Scenarios**:

1. **Given** tasks `A`(dur 2), `B`(dur 3), `C`(dur 1) where both `A` and `B` must finish before `C` starts,
   **When** `criticalPath` is called, **Then** the project `duration` is `4` (the longer chain `B→C` =
   3 + 1), `B` and `C` are in the `critical` set with slack `0`, and `A` is **not** critical with slack `1`
   (A may start up to 1 time-unit late without delaying C).
2. **Given** the same network, **When** `criticalPath` returns, **Then** every task has a `schedule` entry
   with `es`, `ef`, `ls`, `lf`, and `slack` where `ef === es + duration`, `ls === lf - duration`, and
   `slack === ls - es`.
3. **Given** a task network with no precedences at all, **When** `criticalPath` is called, **Then** every
   task starts at `0`, the project `duration` equals the single longest task duration, and every task whose
   duration equals that maximum is critical (slack `0`).
4. **Given** a precedence referencing a task id that is not in the task list, **When** `criticalPath` is
   called, **Then** that precedence is ignored (it does not contribute a constraint and does not error), and
   the remaining network is scheduled normally.

---

### User Story 2 - Measure whether a task's slip moves the milestone (Priority: P1)

A planner is about to revise one task's estimate and wants to know, before committing, whether that change
moves the project finish date. They need a single call that takes the current network, the task to change,
and its new duration, and returns the baseline project duration, the recomputed duration with the change
applied, and a clear boolean: did the milestone move? This is the "slip risk" signal — the same revision is
harmless on a slack-rich task and milestone-moving on a critical one.

**Why this priority**: This is the product-facing differentiator (PRD §8.4 slip risk) and the property the
named safety invariant guards. It is built directly on US1 (`slipImpact` calls `criticalPath` twice — once
for the baseline, once with the slip applied), so it ships alongside it. P1 because "raise an estimate, see
if the deadline moves" is the headline planner interaction this package enables.

**Independent Test**: For a network where one task is critical and another has slack, call `slipImpact`
raising the critical task's estimate and assert `movedMilestone` is `true` with the larger `newDuration`;
call it raising the slack-bearing task within its slack and assert `movedMilestone` is `false` with the
baseline `newDuration` unchanged.

**Acceptance Scenarios**:

1. **Given** tasks `A`(2), `B`(3), `C`(1) with `A→C` and `B→C`, **When** `slipImpact` raises **critical**
   task `B`'s duration from `3` to `5`, **Then** `movedMilestone` is `true` and `newDuration` is `6`
   (the now-longer chain `B→C` = 5 + 1) versus a baseline of `4`.
2. **Given** the same network, **When** `slipImpact` raises **non-critical** task `A`'s duration from `2` to
   `3` (still within A's 1 unit of slack — A's chain becomes 3 + 1 = 4, equal to the critical chain),
   **Then** `movedMilestone` is `false` and `newDuration` stays `4` (the baseline).
3. **Given** any network and task, **When** `slipImpact` is called, **Then** it returns
   `{ baselineDuration, newDuration, movedMilestone }` where `movedMilestone === (newDuration !== baselineDuration)`.

---

### User Story 3 - Drive the schedule from the dependency graph's `depends_on` edges (Priority: P2)

A caller holds the graph's `depends_on` edges (`from depends_on to`) rather than CPM-shaped precedences. They
need to convert those edges into the predecessor/successor precedences `criticalPath`/`slipImpact` expect,
with the direction correct: `from depends_on to` means `to` must finish before `from` can start, so `to` is
the predecessor and `from` is the successor.

**Why this priority**: This is the adapter that lets the CPM engine run over NovaFlow's real graph rather than
synthetic inputs (Constitution Article I — `depends_on` edges are the only dependency model). It is P2
because the scheduling math (US1, US2) is the deliverable and is fully testable without it; this small,
direction-critical mapping is the bridge a graph-backed consumer needs.

**Independent Test**: Pass a single `{ from: 'X', to: 'Y' }` edge to `fromDependsOn` and assert the result is
exactly `[{ predecessor: 'Y', successor: 'X' }]` — proving the dependency direction is inverted correctly so
the depended-upon task is scheduled first.

**Acceptance Scenarios**:

1. **Given** a `depends_on` edge `{ from: 'X', to: 'Y' }` ("X depends on Y"), **When** `fromDependsOn` is
   called, **Then** it returns `[{ predecessor: 'Y', successor: 'X' }]` — Y (the depended-upon) precedes X.
2. **Given** a list of `depends_on` edges, **When** `fromDependsOn` is called and its output is fed straight
   into `criticalPath` with the matching tasks, **Then** the schedule respects every dependency (each
   `from` task starts no earlier than its `to` task finishes).

---

### Edge Cases

- **Dependency cycle**: a precedence graph that contains a cycle (e.g. `A→B` and `B→A`) cannot be
  topologically ordered. The engine MUST detect this and throw `ValidationFailedError`
  (`VALIDATION_FAILED` / 422) rather than loop forever — cycles in dependency edges are *detected, not
  computed over*. `slipImpact` inherits this: slipping a task in a cyclic network throws, it does not hang.
- **Duplicate task ids**: if two tasks share an id, the last one indexed wins (the network is keyed by id);
  the computation does not crash on duplicates.
- **Precedence referencing unknown task(s)**: a precedence whose predecessor or successor is not a known task
  id is silently ignored — it contributes no constraint and causes no error.
- **Empty network**: zero tasks yields a project duration of `0`, an empty critical set, and an empty
  schedule (the topological sort trivially completes).
- **Disconnected tasks / no precedences**: tasks with no incoming or outgoing precedence each start at `0`;
  the project duration is the longest single task; all max-duration tasks are critical.
- **Slip that exactly equals slack**: raising a non-critical task's duration by exactly its slack does **not**
  move the milestone (its chain becomes equal to, not longer than, the critical chain) — the boundary is
  inclusive of "no move".

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The package MUST expose `criticalPath(tasks, precedences)` that, for a set of tasks (each an
  `{ id, duration }`) and precedence constraints (each a `{ predecessor, successor }`), returns the project
  `duration`, the `critical` task id list, and a per-task `schedule` of `{ es, ef, ls, lf, slack }`.
- **FR-002**: `criticalPath` MUST topologically order the precedence DAG using Kahn's algorithm and compute
  the schedule with a forward pass (earliest start/finish) followed by a backward pass (latest finish/start).
- **FR-003**: For each task, `criticalPath` MUST compute earliest finish as `es + duration`, latest start as
  `lf - duration`, and slack as `ls - es`; a sink task's latest finish defaults to the project duration.
- **FR-004**: The project `duration` MUST be the maximum earliest-finish across all tasks (the longest chain).
- **FR-005**: A task MUST be reported in the `critical` set exactly when its slack is `0`; the critical set
  MUST be emitted in topological order.
- **FR-006**: `criticalPath` MUST throw `ValidationFailedError` (from `@novaflow/shared-kernel`,
  code `VALIDATION_FAILED`) when the precedence graph contains a cycle, and MUST NOT loop infinitely.
  (Detected, via `topo.length !== task count` after Kahn's algorithm.)
- **FR-007**: `criticalPath` MUST ignore precedences whose predecessor or successor is not a known task id
  (no error, no spurious constraint).
- **FR-008**: When two tasks share an id, the network MUST be keyed by id with last-write-wins; the
  computation MUST NOT crash on duplicate ids.
- **FR-009**: The package MUST expose `slipImpact(tasks, precedences, taskId, newDuration)` that returns
  `{ baselineDuration, newDuration, movedMilestone }`, where `baselineDuration` is the current critical-path
  duration, `newDuration` is the critical-path duration after `taskId`'s duration is replaced with
  `newDuration`, and `movedMilestone` is `newDuration !== baselineDuration`.
- **FR-010**: `slipImpact` MUST apply the new duration non-destructively (it maps over `tasks` producing a new
  array; the caller's input is not mutated) and MUST recompute via `criticalPath` (so it inherits cycle
  detection — slipping a task in a cyclic network throws rather than hangs).
- **FR-011**: The package MUST expose `fromDependsOn(edges)` that maps each `depends_on` edge
  `{ from, to }` to a precedence `{ predecessor: to, successor: from }` — inverting the direction so the
  depended-upon task (`to`) precedes the dependent task (`from`).
- **FR-012**: The package MUST be a pure domain library: no persistence, no HTTP, no UI, no framework
  dependency — its only runtime dependency is `@novaflow/shared-kernel` (for `ValidationFailedError`). It
  MUST build to ESM with type declarations (`tsup`, target node20) and export its API from a single
  `index.ts` barrel.

### Key Entities *(include if feature involves data)*

- **Task**: a unit of work to be scheduled — `id` (string) and `duration` (number, the estimate). In-memory
  input only; this package stores nothing. Maps to a task node in the broader graph.
- **Precedence**: a directed scheduling constraint — `predecessor` must finish before `successor` may start.
  The CPM-shaped form of a dependency; derived from `depends_on` edges via `fromDependsOn`.
- **TaskSchedule**: the computed scheduling window for one task — `es` (earliest start), `ef` (earliest
  finish), `ls` (latest start), `lf` (latest finish), and `slack` (`ls - es`). Derived, not stored.
- **CpmResult**: the output of `criticalPath` — `duration` (project finish), `critical` (ids with slack 0,
  in topological order), and `schedule` (a record of task id → `TaskSchedule`).
- **SlipImpact**: the output of `slipImpact` — `baselineDuration`, `newDuration`, and `movedMilestone`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any acyclic task network, `criticalPath` returns a schedule in which 100% of tasks satisfy
  `ef === es + duration`, `ls === lf - duration`, `slack === ls - es`, and every task with `slack === 0`
  appears in the `critical` set — verified against hand-computed expectations.
- **SC-002**: Raising a **critical** task's estimate moves the milestone (`movedMilestone === true`) and
  raising a **non-critical** task's estimate within its slack does not (`movedMilestone === false`) — the
  named CRITICAL-PATH invariant, proven for the canonical A/B/C network.
- **SC-003**: A precedence graph with a cycle causes `criticalPath` (and `slipImpact`) to throw
  `ValidationFailedError` in finite time — 0% of cyclic inputs cause an infinite loop or hang.
- **SC-004**: `fromDependsOn` inverts dependency direction correctly in 100% of cases: every
  `{ from, to }` edge becomes `{ predecessor: to, successor: from }`.
- **SC-005**: The package ships with the project's quality gate green —
  `pnpm turbo run typecheck lint build` plus the Vitest `unit` and `invariants` projects pass, including the
  named `critical-path.invariant.test.ts`.

## Assumptions

- Durations and the resulting schedule are unitless non-negative numbers; the engine performs no calendar /
  working-day / resource-leveling math — a duration is added directly to a finish time. Calendar-aware
  scheduling is out of scope for this package.
- The schedule uses the standard CPM finish-to-start precedence semantics only (`predecessor` finishes before
  `successor` starts); other relationship types (start-to-start, lag/lead) are out of scope.
- This is a **pure** computation package with no persistence, no HTTP route, no UI, and no graph repository
  access. Wiring it to a scheduling route, a CPM dashboard, and the live `depends_on` edges read over HTTP is
  a separate downstream epic (the gap analysis tracks a scheduling route + dashboard depending on
  `GET /v1/edges`); `slipImpact` having no production caller yet is expected at this layer.
- Tasks and precedences are supplied in-memory by the caller; the package does not fetch them. `fromDependsOn`
  is the intended bridge from the graph's `depends_on` edges, but the caller supplies the edges.
- The only shared dependency is `@novaflow/shared-kernel` for `ValidationFailedError`; no other NovaFlow
  package is imported, keeping the engine framework-agnostic and reusable by web and mobile (Principle X).
- Safety invariant guarding this feature: **CRITICAL-PATH** — raising a critical task's estimate moves the
  project milestone; raising a non-critical task within its slack does not; a dependency cycle errors (no
  infinite loop) — proven by a named invariant test (Constitution Article I).
