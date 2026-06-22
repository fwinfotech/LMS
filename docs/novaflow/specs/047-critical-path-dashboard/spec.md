# Feature Specification: Critical-Path & Scheduling Dashboard

**Feature Branch**: `047-critical-path-dashboard`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Critical-Path & Scheduling Dashboard — wire the fully-tested CPM engine (`criticalPath`/`slipImpact`/`fromDependsOn`, `cpm.ts:36,184,203`) into a real product surface. Add a scheduling route that reads the dependency graph (depends on epic 040 `GET /v1/edges`), a CPM/critical-path dashboard screen, and surface slip-risk flags on tasks."

## User Scenarios & Testing *(mandatory)*

A project lead opens NovaFlow and needs to know, today, which chain of work decides the project's finish
date, which tasks have breathing room, and what happens to the deadline if a particular task slips. The
scheduling engine that answers these questions already exists and is fully tested, but nothing in the
product calls it: there is no route that reads the dependency graph and runs CPM, no screen that shows the
critical path, and no flag on a task telling its owner that a delay there moves the whole milestone. This
feature connects the existing engine to the live dependency graph and renders the result for humans.

The dependency graph is expressed as `depends_on` edges between task nodes. A `from depends_on to` edge
means `to` must finish before `from` starts. Each task node carries a duration (an estimate in working
days). The Critical Path Method (CPM) computes, per task, earliest/latest start and finish, the slack
(float), the overall project duration, and the ordered set of zero-slack tasks that form the critical path.

### User Story 1 - See the project critical path (Priority: P1)

A project lead wants to open a scheduling dashboard for their project and immediately see the project's
computed finish duration, the ordered chain of tasks on the critical path, and each task's earliest start,
latest start, and slack — all derived live from the current `depends_on` dependency graph and task
durations, without manually feeding data into a calculator.

**Why this priority**: This is the headline differentiator and the MVP. It is the first time the
already-built, fully-tested CPM engine produces value for a user. Every other story in this epic builds on
the same computation. Shipping just this story delivers a usable critical-path view.

**Independent Test**: Seed a workspace with task nodes carrying durations and `depends_on` edges, call the
scheduling endpoint for that project, and confirm it returns the correct project duration, the ordered
critical-path task list, and per-task earliest/latest start-finish and slack — then open the dashboard
screen and confirm the same numbers render with critical tasks visually distinguished.

**Acceptance Scenarios**:

1. **Given** a project with tasks A(2d)→B(3d)→C(1d) chained by `depends_on` edges and a parallel branch
   A→D(1d)→C, **When** the user requests the project schedule, **Then** the response reports a project
   duration of 6 days and a critical path of A, B, C in order.
2. **Given** the same project, **When** the user opens the scheduling dashboard, **Then** each task shows
   its earliest start, latest start, earliest finish, latest finish, and slack, and the critical-path
   tasks (A, B, C) are visually flagged as critical (slack = 0).
3. **Given** a task D that is not on the critical path, **When** the dashboard renders, **Then** D shows a
   positive slack value and is NOT flagged as critical.
4. **Given** the user belongs to workspace W, **When** they request the schedule for a project in W,
   **Then** only tasks and `depends_on` edges within W are read and computed; no node or edge from another
   workspace contributes to the result.
5. **Given** a user whose role lacks read access, **When** they request a project schedule, **Then** the
   request is denied with a machine-readable authorization error and no schedule data is returned.

---

### User Story 2 - Surface slip-risk flags on tasks (Priority: P2)

A task owner wants to know, without leaving the task, whether delaying that task would push the whole
project's finish date — i.e. whether the task is on (or near) the critical path. The scheduling result must
surface a per-task slip-risk indicator so the product can flag at-risk tasks on the dashboard and (where a
task is shown elsewhere) on the task itself.

**Why this priority**: The `slipImpact` capability (`cpm.ts:203`) is fully tested but has no caller; this
story is the gap-analysis item "Slip-risk flag surfaced". It depends on the P1 computation existing but
delivers distinct value: turning the schedule into per-task risk that an owner can act on. It is shippable
on top of P1 without P3.

**Independent Test**: For a seeded project, request the per-task slip-risk classification and confirm
zero-slack tasks are flagged `critical`/high-risk, low-slack tasks within a configured threshold are
flagged `at-risk`, and high-slack tasks are `safe` — then confirm the dashboard renders these flags.

**Acceptance Scenarios**:

1. **Given** a task on the critical path (slack = 0), **When** the schedule is computed, **Then** the task
   carries a slip-risk flag of `critical` (any delay moves the milestone).
2. **Given** a task whose slack is greater than zero but at or below the at-risk threshold, **When** the
   schedule is computed, **Then** the task carries a slip-risk flag of `at-risk`.
3. **Given** a task whose slack exceeds the at-risk threshold, **When** the schedule is computed, **Then**
   the task carries a slip-risk flag of `safe`.
4. **Given** the dashboard is open, **When** slip-risk flags are present, **Then** at-risk and critical
   tasks are visually distinguished from safe tasks (e.g. a badge/color), and the list can be filtered to
   show only at-risk and critical tasks.

---

### User Story 3 - Model a slip and see the milestone impact (Priority: P3)

A planner wants to ask a what-if question: "if task B takes 6 days instead of 3, does the project finish
later, and by how much?" The system must let the planner specify a candidate duration for one task and
return the baseline project duration, the recomputed project duration, and whether the project milestone
moved — without persisting the candidate change.

**Why this priority**: This exposes the `slipImpact` engine (`cpm.ts:203`) as an interactive scenario tool.
It is the most advanced story and is valuable but not required for the MVP; planning what-ifs build on the
schedule and slip-risk surfaces from P1/P2.

**Independent Test**: For a seeded project, submit a what-if request specifying a task id and a new
duration, and confirm the response returns the baseline duration, the recomputed duration, and a boolean
indicating whether the milestone moved — verified against the known-correct engine output, with no
persisted mutation to the task's stored duration.

**Acceptance Scenarios**:

1. **Given** project A→B→C with B at 3d and a baseline duration of 6d, **When** the planner models B at 6d,
   **Then** the response reports baseline 6d, new duration 9d, and milestone moved = true.
2. **Given** a non-critical task D with slack of 2d, **When** the planner models D's duration increased by
   1d (still within slack), **Then** the response reports the project duration unchanged and milestone
   moved = false.
3. **Given** a planner runs a what-if, **When** the request completes, **Then** the stored duration of the
   modeled task is unchanged and no audit/CRDT write occurs for the modeled value.
4. **Given** a what-if references a task id that does not exist in the project, **When** the request is
   made, **Then** the system returns a precise machine-readable validation error and does not compute a
   bogus schedule.

---

### Edge Cases

- **Cyclic dependencies**: the `depends_on` graph contains a cycle (A→B→A). CPM cannot be computed; the
  system MUST return a machine-readable error identifying that a dependency cycle exists (never a 500, per
  the constitution), rather than hanging or returning nonsense. (Cycles are detected, not stored — Principle I.)
- **Missing duration**: a task node has no duration attribute. The system MUST treat its duration as a
  defined default (0 working days) so the schedule is still computable, and the dashboard MUST indicate the
  task was treated as zero-duration.
- **Edges referencing unknown/foreign tasks**: a `depends_on` edge points to a node that is not a task in
  the project (or is in another workspace). Such edges MUST be ignored in the computation (the engine
  already ignores precedences referencing unknown ids), and cross-workspace edges MUST never be read.
- **Empty project**: a project with no tasks (or no `depends_on` edges) MUST return a duration of 0 and an
  empty critical path, and the dashboard MUST render an empty/zero state, not an error.
- **Disconnected tasks**: tasks with no dependencies at all have slack equal to (project duration − their
  own duration) and are reported with their own earliest/latest schedule; they are not on the critical path
  unless they alone define the duration.
- **Self-dependency**: a task with a `depends_on` edge to itself is a degenerate cycle and MUST be rejected
  by the cycle-detection path.
- **Large graphs**: a project with thousands of tasks/edges MUST still compute within the success-criteria
  latency budget or return a clear error, never silently truncate.
- **Duplicate edges**: the same `depends_on` relationship expressed twice MUST not double-count or change
  the result.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST expose a read-only scheduling endpoint under `/v1` that, given a project (or root
  scope) within the caller's workspace, computes and returns the project's CPM schedule using the existing
  `criticalPath` engine.
- **FR-002**: System MUST build the CPM precedence input by reading `depends_on` edges from the dependency
  graph (via the epic-040 `GET /v1/edges` capability / edge read port) and mapping each `from depends_on
  to` edge to a precedence where `to` is the predecessor and `from` is the successor (the `fromDependsOn`
  contract, `cpm.ts:184`).
- **FR-003**: System MUST source each task's duration from the task node's stored attributes, applying a
  default of 0 working days when no duration is present, and MUST expose which tasks used the default.
- **FR-004**: The scheduling response MUST include the overall project duration, the ordered list of
  critical-path task ids, and, per task, the earliest start, earliest finish, latest start, latest finish,
  and slack.
- **FR-005**: System MUST classify each task's slip-risk as `critical` (slack = 0), `at-risk` (0 < slack ≤
  configured threshold), or `safe` (slack > threshold), and include this classification per task in the
  scheduling response, surfacing the previously-unsurfaced slip risk derived from CPM slack.
- **FR-006**: System MUST detect a cycle in the `depends_on` graph and return a machine-readable error code
  (never a 500) identifying the dependency cycle; the response envelope MUST follow `{ data, meta }` and
  error discipline (Principle IX).
- **FR-007**: System MUST restrict every read (tasks, durations, `depends_on` edges) to the caller's
  workspace; data from another workspace MUST never contribute to a schedule (Principle II).
- **FR-008**: System MUST require an authorized role to read a project schedule; the server is the sole
  authority and MUST deny callers whose membership role lacks read access, returning a machine-readable
  authorization error (Principle III).
- **FR-009**: System MUST expose a what-if slip endpoint that accepts a task id and a candidate duration and
  returns the baseline project duration, the recomputed project duration, and whether the milestone moved
  (the `slipImpact` contract, `cpm.ts:203`), without persisting any change to the task's stored duration and
  without writing to `crdt_ops` or `audit_log`.
- **FR-010**: System MUST validate what-if input (task id exists in scope, duration is a non-negative
  number) and return precise machine-readable validation errors for bad input rather than computing a bogus
  result.
- **FR-011**: Users MUST be able to open a critical-path/scheduling dashboard screen for a project that
  renders the project duration, the critical path, and a per-task table of earliest/latest start-finish and
  slack, with critical-path tasks visually distinguished.
- **FR-012**: The dashboard MUST render slip-risk flags (`safe`/`at-risk`/`critical`) per task and MUST
  allow filtering the task list to show only at-risk and critical tasks.
- **FR-013**: The dashboard MUST render empty, zero-duration, and cycle-error states without blank-screening
  — an empty project shows a zero state, a cycle shows an explanatory banner, and an error shows a banner or
  boundary (Principle IX).
- **FR-014**: The scheduling computation and the client-facing schedule model MUST live in
  framework-agnostic shared code (scheduling domain package + `api-client`/shared view logic) reused by web
  and mobile; React/RN components remain thin presentation (Principle X). The CPM math MUST reuse the
  existing engine, not reimplement it.
- **FR-015**: The scheduling endpoints MUST be deterministic and side-effect-free for reads: identical
  graph + durations MUST yield an identical schedule, and the schedule endpoint and what-if endpoint MUST
  NOT mutate graph, CRDT, or audit state.
- **FR-016**: Client schedule fetching MUST unwrap the `{ data }` envelope and map `{ error: { code } }` to
  typed errors; switching workspace MUST purge any cached schedule data (Principle II client mirror).

### Key Entities *(include if feature involves data)*

- **Task node**: a node of type `task` within a workspace; relevant attributes are its identity and its
  `duration` (estimate in working days, default 0). Tasks are the units the CPM engine schedules.
- **`depends_on` edge**: a directed edge between two task nodes within one workspace; `from depends_on to`
  means `to` must finish before `from` starts. This is the precedence relation CPM reads. Cycles among these
  edges are detected and rejected, never stored (Principle I).
- **Project / scheduling scope**: the set of task nodes and `depends_on` edges considered for one CPM run —
  bounded to a single workspace and a project/root scope supplied by the caller.
- **Schedule result (derived, not stored)**: the computed output — project duration, ordered critical-path
  task ids, and per-task `{ earliest start, earliest finish, latest start, latest finish, slack, slip-risk
  flag, used-default-duration }`. Derived live from the graph; not a persisted entity.
- **Slip-risk flag (derived)**: a per-task classification (`safe` / `at-risk` / `critical`) computed from
  CPM slack against a configured at-risk threshold.
- **Slip what-if (transient request/response)**: an input `{ task id, candidate duration }` and an output
  `{ baseline duration, new duration, milestone moved }`; transient, never persisted.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any project whose dependency graph and durations are known, the schedule endpoint returns
  the correct project duration, the correct ordered critical path, and correct per-task slack — matching the
  engine's verified output in 100% of invariant/integration test cases.
- **SC-002**: A project lead can open the scheduling dashboard and identify the critical path and the
  longest project duration within 10 seconds of the screen loading, without manual calculation.
- **SC-003**: The schedule endpoint returns a result for a project of up to 1,000 task nodes and 5,000
  `depends_on` edges in under 1 second (server compute, excluding network) on a typical instance.
- **SC-004**: 100% of `depends_on` cycles produce a machine-readable cycle error and 0% produce a 500 or an
  incorrect schedule.
- **SC-005**: 100% of schedule and what-if requests scoped to workspace W read zero nodes or edges from any
  other workspace (verified by a cross-workspace isolation invariant test).
- **SC-006**: Every task on the critical path is flagged `critical` and every task with positive slack above
  the threshold is flagged `safe`, with 0 misclassifications against the engine's slack output.
- **SC-007**: A planner can run a what-if duration change and see the milestone impact with 0 persisted
  mutations to task durations, CRDT ops, or audit entries (verified by an append-only / no-write invariant).
- **SC-008**: The dashboard never blank-screens on empty, zero-duration, cycle, or error states — each
  renders an explanatory zero-state, banner, or boundary in 100% of those cases.

## Assumptions

- **Engine reuse**: the CPM math is the existing, fully-tested `criticalPath`/`slipImpact`/`fromDependsOn`
  in the scheduling package (`cpm.ts:36,184,203`); this epic wires it up and MUST NOT reimplement it.
- **Dependency on epic 040**: `GET /v1/edges` (filterable by edge type) is available so the route can read
  `depends_on` edges; the edge read port/adapter already exists. This epic depends on 040.
- **Edge semantics**: the dependency relation is the `depends_on` edge type, and `from depends_on to` means
  `to` precedes `from` (consistent with `fromDependsOn`, `cpm.ts:184`, and existing graph usage).
- **Task type & duration**: schedulable nodes are of node type `task`; duration is read from a node
  attribute representing an estimate in working days, defaulting to 0 when absent. Calendar/working-day
  conventions (weekends, holidays) are out of scope for v1; durations are abstract day counts.
- **At-risk threshold**: the default at-risk slack threshold is a small fixed number of working days (chosen
  default: 1 working day), configurable; tasks with 0 < slack ≤ threshold are `at-risk`.
- **Scope selection**: a project/root scope is supplied by the caller; if none is given, the schedule is
  computed over all task nodes and `depends_on` edges in the workspace the caller is authorized to read.
- **Read-only feature**: this epic adds no graph mutations; creating/editing tasks, durations, and
  dependency edges is handled by existing node/edge routes. Scheduling endpoints are reads.
- **Auth boundary**: authorization uses the existing server-side principal resolution and policy; the
  schedule read maps to an existing read permission and the server is the sole authority (Principle III).
- **Mobile parity**: the schedule model and fetching live in shared packages so the mobile shell can reuse
  them; a dedicated polished mobile screen may follow but the shared core ships here (Principle X).
