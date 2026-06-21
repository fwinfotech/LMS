# Feature Specification: Rule-Based Notification Engine

**Feature Branch**: `015-notifications`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Rule-based notification engine (PRD §9.2, Constitution Art. IX) — the #1
real-world notification pain. Given a notification event and a user's routing rules, decide *whether to
deliver now, batch into a digest, or defer past quiet hours*, and explain *why* with a human-readable
trace. Pure, deterministic, explainable: identical inputs always yield an identical decision."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow generates a lot of graph activity — assignments, mentions, dependency changes, status moves.
  The #1 real-world notification pain is being interrupted at the wrong time and drowned in low-value
  pings. This feature is the pure decision core that decides, for ONE event against ONE user's rules,
  whether it should be delivered immediately, batched into a digest, or deferred past quiet hours — and
  records a human-readable reason trace so a user (or a support agent) can answer "why did this fire?".
  It is a deterministic, side-effect-free domain package: it takes an event, the user's rules, and the
  current time, and returns a Decision. It does not send anything, persist anything, or read a clock of
  its own — delivery, scheduling, and persistence are the caller's job.
-->

### User Story 1 - Defer non-urgent events past quiet hours (Priority: P1)

A workspace member sets quiet hours (e.g. 22:00–07:00) so they are not pinged overnight. When a normal
or high-importance event arrives inside that window, the engine must NOT deliver it immediately — it must
defer the notification to the moment the quiet window ends, and it must record *why* it was held. Urgent
events are the deliberate exception (covered by Story 3).

**Why this priority**: This is the headline pain (PRD §9.2): being woken up by non-urgent work. It is the
smallest rule that delivers the core "don't interrupt me at the wrong time" value, and it stands alone —
quiet-hours deferral is useful even with no digest configured. The wrap-around window math
(`isWithinQuietHours`) it requires is the trickiest correctness surface in the package, so getting it
right first de-risks everything else.

**Independent Test**: Construct a `high`-importance event timestamped inside a `{startHour:22,endHour:7}`
window, call `decide(event, { quietHours }, now)`, and confirm the returned `action` is `defer`, the `at`
is the next `07:00:00.000Z`, and `reasons` explains the deferral. Delivers value on its own: any caller
can now hold non-urgent notifications until quiet hours end.

**Acceptance Scenarios**:

1. **Given** a `high`-importance push event at `2026-06-15T23:00:00Z` and rules
   `{ quietHours: { startHour: 22, endHour: 7 } }`, **When** `decide` is called, **Then** the decision is
   `{ action: 'defer', channel: 'push', at: '2026-06-16T07:00:00.000Z' }` and `reasons` contains a
   quiet-hours deferral entry — the event is held to the next end of the quiet window, not delivered at
   23:00.
2. **Given** a wrap-around window `{ startHour: 22, endHour: 7 }`, **When** an event's UTC hour is `23`,
   `0`, or `6`, **Then** `isWithinQuietHours` reports `true` (the window spans midnight); **When** the
   hour is `12`, **Then** it reports `false`.
3. **Given** the same window, **When** an event lands exactly at UTC hour `7` (the end hour), **Then**
   `isWithinQuietHours` reports `false` — the end hour is exclusive, so a 07:00 event is already outside
   quiet hours and is not deferred on quiet-hours grounds.
4. **Given** an event whose UTC time is at or after the day's end-hour instant but still inside the
   window, **When** the engine computes the deferral target via `quietHoursEnd`, **Then** the target is
   the next day's end-hour instant (never a time in the past).

---

### User Story 2 - Batch low/normal events into a digest (Priority: P1)

A workspace member who has not silenced everything but does not want a ping per event configures a daily
digest hour (e.g. 09:00). When a `low` or `normal` event arrives outside quiet hours, the engine must
batch it to the next occurrence of the digest hour rather than delivering it immediately, and record that
it was batched.

**Why this priority**: This is the second half of the §9.2 unlock — turning a stream of low-value pings
into one predictable digest. It is independent of Story 1 (a digest is useful with no quiet hours set)
and is the difference between "usable" and "noisy" for the common case of routine activity.

**Independent Test**: Construct a `normal` email event at `2026-06-15T07:00:00Z` with rules
`{ digest: { atHour: 9 } }` and no quiet hours, call `decide`, and confirm `action` is `batch` and `at`
is `2026-06-15T09:00:00.000Z` (today's 09:00, because 07:00 < 09:00). Move the event to `10:00:00Z` and
confirm it batches to *tomorrow's* 09:00.

**Acceptance Scenarios**:

1. **Given** a `normal` email event at `2026-06-15T07:00:00Z` and rules `{ digest: { atHour: 9 } }`,
   **When** `decide` is called, **Then** the decision is
   `{ action: 'batch', channel: 'email', at: '2026-06-15T09:00:00.000Z' }` with a non-empty `reasons`
   trace naming the digest hour.
2. **Given** a `low`-importance event, **When** `decide` is called with a digest configured (and no quiet
   hours match), **Then** it is batched — both `low` and `normal` importance are digest-eligible.
3. **Given** the digest hour has already passed for the event's day (event at `10:00`, digest at `9`),
   **When** `nextOccurrenceOfHour` computes the batch target, **Then** the target is the *next* day's
   digest hour (`2026-06-16T09:00:00.000Z`), never a time earlier than the event.
4. **Given** a `high`-importance event outside quiet hours with a digest configured, **When** `decide` is
   called, **Then** it is NOT batched — only `low`/`normal` are digest-eligible; `high` falls through to
   immediate delivery.

---

### User Story 3 - Urgent bypass and immediate delivery (Priority: P1)

An `urgent` event (e.g. a critical dependency break or an escalation) must reach the user immediately,
overriding both quiet hours and the digest — and the decision must say so. Conversely, any event that
matches no holding rule (no quiet-hours match, not digest-eligible) is delivered immediately at its own
timestamp. Every path records a reason, so the outcome is always explainable.

**Why this priority**: Without a reliable bypass, users cannot trust quiet hours — they will leave them
off for fear of missing something critical. The urgent bypass is what makes the deferral and digest rules
*safe to enable*. It is the first rule evaluated, so it is foundational to the engine's ordering.

**Independent Test**: Construct an `urgent` event timestamped inside a quiet window, call `decide` with
the current time `now`, and confirm `action` is `deliver`, `at` equals `now.toISOString()` (delivered
now, not at the event time), and `reasons` includes a `bypass` entry. Separately, construct a non-urgent
event matching no rule and confirm it delivers immediately at the event's own time.

**Acceptance Scenarios**:

1. **Given** an `urgent` push event at `2026-06-15T23:00:00Z` (inside a `{22,7}` quiet window) and
   `now = 2026-06-15T23:00:05Z`, **When** `decide` is called, **Then** the decision is
   `{ action: 'deliver', channel: 'push', at: '2026-06-15T23:00:05.000Z' }` — delivered at `now`,
   bypassing quiet hours — and `reasons` contains an entry mentioning `bypass`.
2. **Given** an `urgent` event but rules with `urgentBypass: false`, **When** `decide` is called, **Then**
   the urgent fast-path does NOT fire; the event is evaluated against the remaining rules (quiet
   hours/digest) like any non-urgent event — the bypass is opt-out-able.
3. **Given** a `normal` event outside any quiet window with no digest configured, **When** `decide` is
   called, **Then** the decision is `{ action: 'deliver', at: <event.at> }` with the reason "delivered
   immediately" — the default when no holding rule applies.
4. **Given** identical `event`, `rules`, and `now`, **When** `decide` is called twice, **Then** the two
   `Decision` objects are deeply equal — the engine is deterministic and side-effect-free.

---

### Edge Cases

- **Urgent inside quiet hours**: the urgent fast-path is evaluated *first*, so an urgent event is
  delivered at `now` and never reaches the quiet-hours branch — quiet hours do not hold urgent events
  (unless `urgentBypass` is explicitly `false`).
- **High importance during quiet hours**: deferred — only `urgent` is exempt from quiet hours; `high`,
  `normal`, and `low` are all held to the window end.
- **Degenerate quiet window** (`startHour === endHour`): `isWithinQuietHours` returns `false` — a
  zero-width window covers nothing, so nothing is deferred on its account.
- **Same-day vs wrap-around window**: `{1,5}` covers hours 1–4 (start < end); `{22,7}` wraps midnight and
  covers 22,23,0..6 (start > end). Both are handled; the end hour is always exclusive.
- **Digest hour already passed today**: batched to the *next* day's digest hour, never to a past instant.
- **Event time at exactly the digest/end hour**: `nextOccurrenceOfHour` requires the candidate to be
  *strictly after* `from` (rolls to next day if equal); `quietHoursEnd` accepts a candidate at or after
  `from` (uses today's end-hour if the event is exactly at it).
- **No rules at all** (`{}`): no urgent path, no quiet hours, no digest → the event is delivered
  immediately at its own `at`.
- **Channel is passed through untouched**: the engine never changes the event's channel; the returned
  `channel` always equals the event's `channel` regardless of action.
- **Determinism / no ambient time**: `decide` never reads a clock of its own; `now` is an explicit
  argument, so the function is pure and reproducible (the bedrock of the NOTIFY invariant).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The engine MUST expose a pure function `decide(event, rules, now)` that, given one
  `NotificationEvent`, one set of `UserRules`, and the current time `now`, returns exactly one `Decision`
  with an `action` of `deliver`, `batch`, or `defer`.
- **FR-002**: `decide` MUST be deterministic and side-effect-free: identical `event`, `rules`, and `now`
  MUST always yield a deeply-equal `Decision`, and the function MUST NOT read an ambient clock, mutate its
  inputs, or perform I/O.
- **FR-003**: Every `Decision` MUST carry a non-empty `reasons: string[]` trace explaining why that action
  was chosen (e.g. `urgent: bypass`, `quiet hours: deferred to window end`, `digest: batched to 9h`,
  `delivered immediately`), so the outcome is human-explainable.
- **FR-004**: When `event.importance === 'urgent'` and `rules.urgentBypass` is not `false`, the engine
  MUST short-circuit to `{ action: 'deliver', at: now }`, bypassing both quiet hours and the digest, and
  record a bypass reason. This urgent fast-path MUST be evaluated before all other rules.
- **FR-005**: When a `quietHours` window is configured and the event's UTC time falls inside it and the
  event is not `urgent`, the engine MUST `defer` the notification to the next end-of-window instant
  (`quietHoursEnd`) and record a quiet-hours reason.
- **FR-006**: `isWithinQuietHours(date, quietHours)` MUST correctly classify both same-day windows
  (`startHour < endHour`, e.g. `{1,5}` covers 1–4) and wrap-around windows that span midnight
  (`startHour > endHour`, e.g. `{22,7}` covers 22,23,0..6), MUST treat the end hour as *exclusive*, and
  MUST return `false` for a degenerate window where `startHour === endHour`.
- **FR-007**: When a `digest` is configured and the event is `low` or `normal` importance (and no quiet
  window applies), the engine MUST `batch` the notification to the next occurrence of the digest hour
  (`nextOccurrenceOfHour`) and record a digest reason. `high` and `urgent` events MUST NOT be batched.
- **FR-008**: `nextOccurrenceOfHour(from, hour)` MUST return the UTC instant at `hour:00:00.000` that is
  *strictly after* `from` — today's if `from` is before it, otherwise the next day's — so a batch target
  is never at or before the event time.
- **FR-009**: `quietHoursEnd(from, quietHours)` MUST return the UTC instant at `endHour:00:00.000` that is
  *at or after* `from` — today's if the candidate is ≥ `from`, otherwise the next day's — so a deferral
  target is never in the past.
- **FR-010**: When no holding rule applies (not urgent-bypassing, not inside quiet hours, not
  digest-eligible), the engine MUST `deliver` the notification immediately at the event's own time
  (`event.at`) with a "delivered immediately" reason.
- **FR-011**: The engine MUST pass the event's `channel` through to the `Decision` unchanged for every
  action — it routes *when*, never *where*.
- **FR-012**: All time computation MUST be performed in UTC (`getUTC*` / `Date.UTC`) so decisions are
  independent of the host machine's local timezone.
- **FR-013**: The decision precedence MUST be, in order: urgent bypass → quiet-hours defer → digest batch
  → immediate deliver. The first matching rule wins and returns.
- **FR-014**: The package MUST be a pure, framework-agnostic domain package (`@novaflow/notifications`)
  with no infrastructure dependency — it sends nothing, persists nothing, and exposes only the decision
  function and its helpers; delivery, scheduling, and persistence are the caller's responsibility.

### Key Entities *(include if feature involves data)*

- **NotificationEvent**: a single notification candidate — `id` (string), `importance`
  (`low | normal | high | urgent`), `channel` (`in_app | email | push`), and `at` (ISO-8601 UTC string,
  the event's logical time). This is the unit the engine routes.
- **UserRules**: the recipient's routing configuration — optional `digest: { atHour }` (the daily digest
  hour, 0–23), optional `quietHours: { startHour, endHour }` (the do-not-disturb window, end-exclusive,
  may wrap midnight), and optional `urgentBypass` (boolean; urgent events bypass holds unless this is
  explicitly `false`).
- **QuietHours**: a do-not-disturb window expressed as `startHour`/`endHour` (UTC hours, 0–23). The end
  hour is exclusive; `start > end` denotes a window that wraps midnight; `start === end` denotes a
  degenerate window covering nothing.
- **Decision**: the engine's output — `action` (`deliver | batch | defer`), `channel` (passed through from
  the event), `at` (ISO-8601 UTC string: `now` for an urgent bypass, the digest hour for a batch, the
  window end for a defer, or the event time for an immediate deliver), and `reasons` (the human-readable
  trace of *why* this action fired). Derived, never stored by this package.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any event/rules/now, `decide` returns exactly one of the three actions
  (`deliver | batch | defer`) and never throws on a well-formed input; 100% of decisions carry a non-empty
  `reasons` trace.
- **SC-002**: Calling `decide` twice with identical inputs yields deeply-equal `Decision` objects in 100%
  of cases (determinism), proven by the NOTIFY invariant test.
- **SC-003**: A non-urgent event inside a quiet window is deferred to the exact next window-end instant in
  100% of cases — a `{22,7}` window holding a 23:00 event resolves to the next `07:00:00.000Z`, never a
  past time and never immediate.
- **SC-004**: An `urgent` event (with `urgentBypass` not disabled) is delivered at `now` regardless of
  quiet hours in 100% of cases, with a bypass reason recorded.
- **SC-005**: A `low`/`normal` event with a digest configured is batched to the next occurrence of the
  digest hour (today if the hour is still ahead, otherwise tomorrow) in 100% of cases, never to a past
  instant.
- **SC-006**: `isWithinQuietHours` classifies wrap-around windows, same-day windows, the exclusive end
  hour, and the degenerate zero-width window correctly — the unit suite covers the inside, outside, and
  end-exclusive boundary and passes.
- **SC-007**: The package is purely deterministic with no I/O or ambient clock read; the full gate
  (`typecheck`/`lint`/`build` + Vitest `unit`/`integration`/`invariants`) passes green with the package's
  own invariant and unit suites included.

## Assumptions

- **Decision core only, not delivery**: this package decides *what to do and when*; it does not send,
  enqueue, persist, or schedule anything. Channel transport (email/push/in-app), the durable notification
  queue, and the actual firing at the computed `at` are the caller's responsibility (and per the
  constitution's operability note, any durable queue must use a persistent/shared store before being
  trusted beyond a single instance — out of scope for this pure core).
- **`now` is injected, never read**: the current time is always passed in as an argument so the function
  stays pure and testable; the package never calls `Date.now()` or constructs an ambient clock.
- **All times are UTC**: events carry ISO-8601 UTC timestamps and all hour math uses UTC; per-recipient
  local-timezone resolution (mapping a user's local quiet hours to UTC) is the caller's concern and out of
  scope for v1.
- **End hour is exclusive; windows may wrap midnight**: `{22,7}` means 22:00 up to (not including) 07:00.
  A degenerate `{h,h}` window covers nothing. These conventions are fixed by the helpers and assumed by
  callers.
- **Importance and channel vocabularies are fixed**: importance is one of `low|normal|high|urgent` and
  channel is one of `in_app|email|push`; extending these is out of scope for this engine.
- **No grouping/threading/dedup across events**: the engine decides per single event; batching here means
  "scheduled to the digest hour", not merging multiple events into one digest payload — assembling the
  digest body from batched events is the caller's job.
- **No persistence, no multi-tenancy surface of its own**: as a pure function the package has no
  `workspace_id`, no database, and no route; workspace isolation and authorization are enforced by the
  callers that wire it into the graph/API layers.
- **Safety invariant guarding this feature**: **NOTIFY** — a digest batches a normal event to the digest
  hour; quiet hours defer a non-urgent event to the window end; urgent bypasses; and identical inputs
  yield an identical decision — proven by the named invariant test
  `packages/notifications/src/notifications.invariant.test.ts` (constitution Principles I, IX, X).
