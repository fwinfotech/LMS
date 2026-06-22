# Feature Specification: Productivity — WIP Limits, Celebrations & Time-Tracking

**Feature Branch**: `054-productivity-timetracking`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-2 productivity (roadmap 016) + Lens-B time-tracking. Add WIP-limit warnings and completion celebrations to My Day, which today renders date buckets only with no WIP or celebration logic anywhere. Add native time-tracking as durable TimeEntry nodes that persist the currently-evaporating Pomodoro focus sessions and feed REAL throughput into forecasting (epic 048)."

## User Scenarios & Testing *(mandatory)*

<!--
  Three independently testable slices: (1) durable time-tracking that persists work, (2) WIP-limit
  warnings that protect focus, (3) completion celebrations that close the loop. Each delivers value alone.
-->

### User Story 1 - Persist my focus sessions and time worked (Priority: P1)

As a person doing focused work, I start a focus/Pomodoro session (or log time manually) against a task, and that
time is captured as a durable record attached to the task and to me — so when the session ends, the browser closes,
or I switch devices, my logged effort is not lost and shows up later as real work history.

**Why this priority**: This is the foundational, highest-value slice. Today the Pomodoro timer lives entirely in
React component state (`apps/web/src/lib/pomodoro.ts`, `pomodoro-timer.tsx`): when the tab closes the count
evaporates, nothing is written to the graph, and nothing downstream can ever consume it. Without durable TimeEntry
records, neither real throughput (Story 3) nor any reporting is possible. It is the prerequisite for the time-tracking
half of the epic and unblocks the forecasting hand-off to epic 048.

**Independent Test**: Start a timer against a task, stop it, reload the app (or query from another client) — a
TimeEntry node with the elapsed duration exists, is linked to the task and the author, and survives the reload.
Manual time entry against a task produces the same durable record. Deliverable on its own: a verifiable, queryable
time log per task and per person.

**Acceptance Scenarios**:

1. **Given** I am signed in to a workspace and viewing a task I can see, **When** I start a focus session against that
   task and later stop it, **Then** a TimeEntry node is created in my workspace, owned by me, linked to the task, with
   a start time, end time, and a non-negative duration equal to the elapsed focused time.
2. **Given** a focus session is running and I close the browser tab without stopping it, **When** I reopen the app,
   **Then** the prior session is either resumed where it left off or already persisted up to the last recorded tick,
   so no acknowledged focused time is silently lost.
3. **Given** I worked offline and logged time manually with the same client-supplied entry id twice (a retry),
   **When** both requests reach the server, **Then** exactly one TimeEntry node exists for that id (idempotent write).
4. **Given** a task with two TimeEntry nodes of 25 and 15 minutes, **When** I view that task, **Then** the total
   tracked time shown is exactly 40 minutes and lists both entries.
5. **Given** I attempt to log time against a task in a workspace I am not a member of, **When** the write is submitted,
   **Then** it is rejected with a machine-readable authorization error and no TimeEntry is created.
6. **Given** I submit a time entry whose end time precedes its start time, **When** the write is validated, **Then** it
   is rejected with a precise validation error code (never a 500) and no node is created.

---

### User Story 2 - Warn me before I overload a status bucket (WIP limits) (Priority: P2)

As a person managing my day, I see a clear warning when the number of in-progress tasks I own exceeds a configured
work-in-progress (WIP) limit, so I am nudged to finish before starting more.

**Why this priority**: My Day (`my-day-view.tsx`, `view-blocks` `myDay()`) currently buckets tasks by due date only —
there is zero WIP or limit logic anywhere in the codebase. WIP warnings are pure read-side derivation over data already
present (task status + ownership), so they are valuable and shippable without the durable-write machinery of Story 1.
Ranked P2 because Story 1 is the epic's load-bearing dependency for the time-tracking half; WIP warnings stand alone.

**Independent Test**: With a WIP limit of 3 and four in-progress tasks owned by the current user, My Day renders a
visible over-limit warning naming the bucket and the count vs. limit; with three or fewer it shows no warning. Fully
testable against the My Day view and the shared bucketing logic with no server write.

**Acceptance Scenarios**:

1. **Given** a WIP limit of 3 for the in-progress status and I own 4 in-progress tasks, **When** I open My Day,
   **Then** a warning indicates I am over the limit and shows current count (4) versus limit (3).
2. **Given** the same limit of 3 and I own exactly 3 in-progress tasks, **When** I open My Day, **Then** no over-limit
   warning is shown (the limit is inclusive: at-limit is allowed, over-limit warns).
3. **Given** I am over the WIP limit and I move one in-progress task to done, **When** the view refreshes, **Then** the
   count drops to 3 and the warning clears, without a page reload.
4. **Given** no WIP limit is configured, **When** I open My Day, **Then** tasks are bucketed as today and no WIP
   warning is ever shown (the feature is opt-in / silent by default).
5. **Given** WIP limits are evaluated, **When** counting in-progress tasks, **Then** only tasks the current user owns
   and can see in the current workspace are counted (no cross-user or cross-workspace leakage).

---

### User Story 3 - Celebrate completed work and feed real throughput (Priority: P3)

As a person finishing tasks, when I complete a task I get a brief, dismissible celebration, and the completion plus my
tracked time roll up into a real throughput signal that forecasting (epic 048) consumes instead of synthetic samples.

**Why this priority**: Completion celebrations close the motivational loop and are low-risk UI, while the throughput
hand-off turns durable TimeEntry records (Story 1) and completion events into the empirical `throughputSamples` that
`packages/forecasting` already expects (`ForecastInput.throughputSamples`). Ranked P3 because it composes Stories 1 and
2: celebrations need completion detection, and real throughput needs persisted entries to exist first.

**Independent Test**: Marking a task done surfaces a one-time, dismissible celebration in My Day; and a throughput
query over a date window returns completed-task counts per period derived from actual completions/TimeEntry data, which
forecasting can be pointed at. Each half is independently observable.

**Acceptance Scenarios**:

1. **Given** I have an in-progress task in My Day, **When** I mark it done, **Then** a brief celebration appears once
   for that completion and can be dismissed, and it does not reappear on the next refresh for the same task.
2. **Given** I complete several tasks across a week, **When** throughput is computed for that workspace and user over
   the week, **Then** the result reflects the actual number of tasks completed per period (real, not synthetic).
3. **Given** completed tasks with tracked TimeEntry nodes, **When** forecasting requests throughput input, **Then** it
   receives empirical per-period samples sourced from the real completion/time data rather than placeholder values.
4. **Given** a task is completed and later reopened, **When** throughput is recomputed, **Then** the period count is
   adjusted so a reopened task is not double-counted as completed.
5. **Given** a workspace with no completions in the window, **When** throughput is computed, **Then** an empty/zero
   series is returned (forecasting receives a well-formed empty sample set, not an error).

---

### Edge Cases

- **Concurrent timers**: A user starts a focus session on Task A then starts one on Task B without stopping A. The
  system MUST define one active-session policy (default: at most one active focus session per user; starting a new one
  auto-stops and persists the prior). The active session is single-writer per user.
- **Clock skew / negative duration**: A client reports an end time before the start time, or a duration larger than the
  wall-clock window. Duration MUST be clamped to a non-negative, sane bound (default cap: 24h per entry) and rejected if
  start/end are inconsistent.
- **Tab close mid-session**: Unsaved elapsed time between the last persisted tick and the close is bounded by the
  persistence cadence (default: heartbeat at most every 60s), so at most one cadence interval of time can be lost.
- **Editing/deleting a logged entry**: Correcting a mistaken entry. TimeEntry edits are new ops on the node; the audit
  trail retains history (append-only), and throughput recomputes from current entries.
- **WIP limit of 0 or negative**: A nonsensical limit value. Treated as "no limit configured" (silent) rather than
  warning on every task.
- **Status with no defined WIP limit**: Only configured statuses are evaluated; unconfigured statuses never warn.
- **Celebration spam**: Bulk-completing 20 tasks at once. Celebrations MUST be rate-limited/coalesced into at most one
  visible celebration per completion batch so the UI is not flooded.
- **Reopening a celebrated task**: Re-completing a previously-celebrated task. Celebration may re-fire on a genuine new
  completion transition (open→done), not on idempotent re-saves of an already-done task.
- **Timezone for "per period" throughput**: Period bucketing uses the workspace/user timezone consistently so a task
  finished at 11pm local is counted in the correct day.
- **Time on a deleted task**: A TimeEntry whose task is later deleted. The entry remains a valid historical record;
  throughput counts it under the author, and the dangling task link is handled gracefully (no crash, no leak).

## Requirements *(mandatory)*

### Functional Requirements

**Time-tracking — durability (Story 1)**

- **FR-001**: System MUST represent tracked work as durable `TimeEntry` nodes in the graph, each carrying a start time,
  end time, computed duration, source (focus session vs. manual), and the author.
- **FR-002**: System MUST link every TimeEntry to the task it tracks via a `tracked_for` edge and to its author via a
  `logged_by` edge (or the established ownership mechanism), so a task's total time and a person's logged time are both
  reachable by traversal.
- **FR-003**: System MUST persist focus-session progress on a heartbeat cadence (default at most every 60s) so that an
  unexpected client exit loses at most one cadence interval of acknowledged focused time.
- **FR-004**: Users MUST be able to start, pause, resume, and stop a focus session against a specific task, and the
  resulting elapsed focused time MUST be written as a TimeEntry on stop.
- **FR-005**: Users MUST be able to manually create a TimeEntry against a task with an explicit start/end (or duration).
- **FR-006**: Users MUST be able to view the total tracked time for a task and the list of its TimeEntry records.
- **FR-007**: System MUST enforce that at most one focus session is active per user at a time; starting a new session
  while one is active MUST stop and persist the prior session first.
- **FR-008**: System MUST treat TimeEntry creation as an unsafe write that carries a client-supplied idempotency/natural
  key, so a retried or replayed (offline) create produces exactly one TimeEntry.
- **FR-009**: System MUST validate TimeEntry inputs (end ≥ start, duration ≥ 0, duration within the sane cap) and reject
  invalid input with a machine-readable error code in the `{ data, meta }` envelope — never a 500 for bad input.
- **FR-010**: System MUST scope all TimeEntry reads, writes, and aggregations to the caller's workspace; a TimeEntry in
  workspace A MUST NOT be reachable from workspace B.
- **FR-011**: System MUST enforce that a user may only create/edit TimeEntry records they own and only against tasks they
  are authorized to see in the current workspace; the server is the sole authority on this.
- **FR-012**: System MUST treat TimeEntry edits and corrections as new ops, preserving the append-only audit history of
  the entry rather than destructively overwriting it.

**WIP limits (Story 2)**

- **FR-013**: System MUST allow a per-workspace (with optional per-user override) WIP limit to be configured for one or
  more task statuses (default focus: the in-progress status).
- **FR-014**: System MUST count, for WIP evaluation, only tasks the current user owns and can see in the current
  workspace whose status matches the limited status.
- **FR-015**: My Day MUST surface a clear over-limit warning naming the affected status, the current count, and the
  configured limit when the owned count strictly exceeds the limit.
- **FR-016**: System MUST treat the WIP limit as inclusive (at-limit shows no warning; only over-limit warns) and MUST
  treat an absent, zero, or negative limit as "no limit configured" (no warning).
- **FR-017**: The WIP warning MUST update reactively as task statuses change, without a full page reload.

**Celebrations & throughput (Story 3)**

- **FR-018**: System MUST surface a brief, dismissible celebration on a genuine task completion transition (a status
  change into the done state), shown at most once per completion event.
- **FR-019**: System MUST coalesce/rate-limit celebrations so a bulk completion produces at most one visible celebration
  per batch, never one modal per task.
- **FR-020**: System MUST compute empirical throughput (completed-task counts per period, optionally weighted/augmented
  by TimeEntry data) over a requested date window, scoped to workspace and, where requested, to a user.
- **FR-021**: System MUST expose the empirical throughput series in a shape directly consumable as forecasting's
  `throughputSamples` input (epic 048), replacing synthetic samples with real data.
- **FR-022**: System MUST bucket throughput by period using a consistent timezone and MUST NOT double-count a task that
  was completed, reopened, and completed again within the same period.
- **FR-023**: System MUST return a well-formed empty series (not an error) when there are no completions in the window.

**Cross-cutting**

- **FR-024**: Time-tracking, WIP, and throughput logic that is reusable across web and mobile MUST live in shared
  framework-agnostic packages (e.g. `view-blocks` for derivation, `forecasting`/analytics for throughput), with the
  React/RN components as thin presentation — not duplicated per platform.
- **FR-025**: System MUST record an audit entry for TimeEntry create/edit and for celebration-triggering completions so
  the productivity signals are reconcilable with the append-only audit.

### Key Entities *(graph model)*

- **TimeEntry (node type)**: A durable record of tracked work. Attributes: `startedAt`, `endedAt`, `durationSeconds`
  (derived, non-negative), `source` (`focus` | `manual`), optional `note`, author (`created_by`/owner). Replaces the
  ephemeral Pomodoro component state. Lives in exactly one workspace.
- **FocusSession (transient state, persisted as TimeEntry)**: The active timer for a user (phase focus/break, status,
  remaining, the task under focus). At most one active per user; on stop/heartbeat it materializes into a TimeEntry — it
  is not a separate durable node, just the in-flight precursor.
- **`tracked_for` (edge type)**: TimeEntry → Task. Establishes which task a logged entry belongs to; a task's total time
  is the sum over inbound `tracked_for`.
- **`logged_by` (edge type)** *(or reuse of node ownership/`created_by`)*: TimeEntry → Person/author. Establishes whose
  time it is; a person's logged time is reachable via outbound `logged_by`.
- **WipLimit (configuration)**: A per-workspace (optional per-user) mapping of task status → maximum allowed in-progress
  count. Stored on workspace/user properties; drives the warning derivation. Not a graph node in v1 (configuration, not
  content) — see Assumptions.
- **Task (existing node type)**: Source of WIP counts (by `status`), completion transitions (celebrations), and
  throughput (count completed per period). Already exists with `status`, `assignee`, `due`, `estimate`.
- **Throughput series (derived projection)**: Not stored; a computed per-period count of completed tasks (and/or tracked
  time) over a window, produced for forecasting. Derived from Task completion history + TimeEntry nodes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of stopped focus sessions and manual time logs produce a durable TimeEntry that survives a client
  reload and is visible from a second client (zero evaporation of acknowledged time).
- **SC-002**: An unexpected client exit during a focus session loses no more than one heartbeat interval (default ≤ 60s)
  of acknowledged focused time.
- **SC-003**: A retried/replayed TimeEntry create produces exactly one TimeEntry (0 duplicates) across 100% of replay
  attempts in the idempotency test.
- **SC-004**: A task's displayed total tracked time equals the exact sum of its TimeEntry durations in 100% of cases.
- **SC-005**: WIP over-limit warnings are correct (shown iff owned in-progress count > configured limit) in 100% of the
  threshold test cases, including the at-limit boundary (no false positive at exactly the limit).
- **SC-006**: 0% of WIP counts or TimeEntry aggregations include data from another user or another workspace.
- **SC-007**: A completion transition shows exactly one celebration per event, and a bulk completion of N tasks shows at
  most one celebration (no per-task modal flood).
- **SC-008**: Throughput computed over a window equals the actual count of completed tasks per period (reopened-then-
  recompleted tasks counted once) in 100% of the throughput test cases.
- **SC-009**: Forecasting fed by the real throughput series produces a forecast with `samplesUsed` > 0 reflecting actual
  data when completions exist, and a well-formed empty/zero series (no error) when none exist.
- **SC-010**: Invalid TimeEntry input (end < start, etc.) returns a machine-readable error code with a `{ data, meta }`
  envelope in 100% of malformed-input cases and never a 500.

## Assumptions

- **Active-session policy**: At most one active focus session per user (single active timer). Starting a new one
  auto-stops and persists the prior. Chosen as the simplest correct default; multi-timer is out of scope for v1.
- **Heartbeat cadence**: Focus-session progress persists at most every 60s; this bounds worst-case lost time. Tunable.
- **Duration cap**: A single TimeEntry is capped at 24h; longer reported spans are rejected as likely clock/skew errors.
- **WIP limit storage**: WIP limits are configuration on the workspace (with optional per-user override) stored in
  existing `properties` jsonb, not a new graph node type, because they are settings rather than connected content. The
  default limited status is the in-progress status; the feature is opt-in (no limit ⇒ no warning).
- **WIP scope**: WIP counts are per-user (tasks the caller owns/is assigned), matching the "My Day" personal context.
  A team/board-wide WIP limit is a later extension.
- **Throughput definition**: Throughput = completed tasks per period (day/week per request), the empirical signal
  `packages/forecasting` already expects via `ForecastInput.throughputSamples`. TimeEntry data augments but does not
  replace the completion count in v1. The Monte-Carlo/cycle-time forecasting engine is owned by epic 048; this epic
  delivers the real-throughput source it consumes.
- **Ownership enforcement**: This epic relies on per-node `created_by` ownership for TimeEntry; it assumes the
  `created_by` column and ownership enforcement delivered by epic 056 (fine-grained RBAC), plus the graph/edge write
  surface from epic 040, provide the foundation it builds on, rather than re-deriving them here.
- **Auth**: The current dev header stand-in (`x-account-id`/`x-workspace-id`/`x-role`) remains the principal source;
  this epic enforces workspace/ownership scoping through the established principal-resolution function and is unaffected
  when real auth swaps in behind it.
- **Celebration UI is client-side**: Celebrations are presentation reacting to a real server-confirmed completion
  transition; no celebration is shown for an unconfirmed or failed write.
- **Mobile parity**: Shared derivation/throughput logic lives in shared packages so the bare-RN mobile app can reuse it;
  full mobile timer UI may follow the web slice but the shared core is built once.
