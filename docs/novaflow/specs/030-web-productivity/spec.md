# Feature Specification: Web Productivity — My Day, Focus/Pomodoro, Wrap-up Journal

**Feature Branch**: `030-web-productivity`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "My Day, Focus/Pomodoro, wrap-up journal (PRD §16, Frontend Art. 2). Close the
report caveat 'no productivity surfaces on web' — give the web app a daily landing surface that buckets a
member's tasks for today, a focus timer to work through them, and a private end-of-day journal."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow had every graph surface on web (board / table / timeline / calendar, node CRUD, NovaQL console,
  conflict cards) but no *personal-productivity* surface: nowhere to start the day, no focus timer, no place
  to reflect. PRD §16 calls for a "My Day" experience. This feature adds three independently useful blocks —
  a task-for-today bucketer, a Pomodoro focus timer, and a private per-day wrap-up journal — composed into a
  single "My Day" page that becomes the app's default landing route. The task-bucketing logic is promoted
  into the shared `@novaflow/view-blocks` package so web and mobile share one implementation.
-->

### User Story 1 - Start the day on My Day (Priority: P1)

A signed-in workspace member opens the web app and lands on **My Day**: their tasks bucketed into Overdue,
Today, Upcoming, and No date relative to the current day. Before this feature the app landed on the board
and there was no surface that answered "what should I focus on today?" — the explicit PRD §16 gap and the
"no productivity surfaces on web" report caveat this feature closes.

**Why this priority**: This is the landing experience and the headline of the feature — the first thing a
member sees. It reuses the already-built task query (`useNodes('tasks')`) and the already-built `myDay()`
bucketer (promoted here into shared `view-blocks`), so it is the smallest change with the largest daily
value. The Focus timer and Wrap-up journal hang off this page.

**Independent Test**: Sign in with a set of tasks whose `due` dates span past / today / future / absent,
open the app, and confirm it lands on `/myday` and renders each task in exactly one of the four sections
with the section counts matching.

**Acceptance Scenarios**:

1. **Given** a signed-in member with tasks due before today, due today, due in the future, and with no due
   date, **When** the app loads, **Then** it redirects from `/` to `/myday` and renders four sections —
   Overdue, Today, Upcoming, No date — with each task appearing under exactly one section and each section
   showing its count.
2. **Given** a task whose `due` is earlier than the start of the current UTC day, **When** My Day renders,
   **Then** that task appears under **Overdue**.
3. **Given** a task whose `due` falls within the current UTC day, **When** My Day renders, **Then** that task
   appears under **Today**.
4. **Given** a task whose `due` is on or after the start of tomorrow (UTC), **When** My Day renders, **Then**
   that task appears under **Upcoming**.
5. **Given** a task with no `due` property (or an unparseable one), **When** My Day renders, **Then** that
   task appears under **No date**.
6. **Given** a section with no tasks, **When** My Day renders, **Then** that section shows an em-dash
   placeholder rather than a blank gap.
7. **Given** the tasks query is loading or errors, **When** My Day renders, **Then** it shows a loading
   indicator or an error banner respectively — it never blank-screens.

---

### User Story 2 - Focus with a Pomodoro timer (Priority: P1)

A member working through their My Day tasks wants a focus timer. The Focus panel runs a Pomodoro: a 25-minute
focus phase alternating with a 5-minute break, started / paused / resumed / skipped / reset by the member,
counting completed focus sessions. The whole timer is a pure reducer so it is deterministic and testable; the
React layer only supplies a 1-second tick while running.

**Why this priority**: Focus time is the core "do the work" half of a productivity surface (PRD §16) and the
Pomodoro carries this feature's strongest safety invariant (a timer that miscounts sessions or runs negative
erodes trust). It is independent of the journal and ships alongside My Day on the same page.

**Independent Test**: Drive the reducer (or the rendered timer): start it, let the focus phase elapse, and
confirm it rolls into the break phase with the break duration and the focus-session count incremented by
exactly one; confirm ticks do nothing while idle or paused.

**Acceptance Scenarios**:

1. **Given** a freshly mounted timer, **When** nothing has been started, **Then** it shows the **focus**
   phase at the full focus duration (25:00) with status idle and zero completed focus sessions.
2. **Given** an idle timer, **When** the member presses **Start**, **Then** the status becomes running and a
   1-second tick decrements the remaining time.
3. **Given** a running focus phase whose remaining time reaches zero, **When** the next tick fires, **Then**
   the timer rolls into the **break** phase at the break duration, stays running, and the completed-focus
   count increases by exactly one.
4. **Given** a running break phase whose remaining time reaches zero, **When** the next tick fires, **Then**
   the timer rolls back into the **focus** phase and the focus count does **not** increase (only focus
   completions count).
5. **Given** a running timer, **When** the member presses **Pause** then **Resume**, **Then** ticks are
   ignored while paused and resume continues from the same remaining time.
6. **Given** any state, **When** the member presses **Skip**, **Then** the timer advances to the next phase
   immediately (counting a focus session if skipping out of focus); **When** the member presses **Reset**,
   **Then** it returns to a fresh idle focus phase at full duration with the count back at zero.
7. **Given** the timer is not running (idle or paused), **When** ticks would otherwise fire, **Then** the
   remaining time never changes.

---

### User Story 3 - Write a private daily wrap-up (Priority: P2)

At the end of the day a member writes a private wrap-up note — "what did you get done today?" — that is keyed
to the current date, persists locally, and is read back when they return. Each day's entry is independent:
writing today's note never touches yesterday's, and entries survive a reload. The journal is device-local by
design (the "private" in the spec) — it lives in the same local key-value store the offline queue uses
(localStorage on web), not on the server.

**Why this priority**: Reflection is the closing third of the My Day experience (PRD §16). It is P2 because
it is the smallest of the three blocks and depends on the app runtime exposing a `journal` (added here), but
it still delivers on its own: a member can keep a running private log.

**Independent Test**: Write a note for a date, read it back, write a different date, and confirm the first is
unchanged; overwrite the same date and confirm it replaces in place; construct a fresh journal over the same
store and confirm the note is still there (survives reload).

**Acceptance Scenarios**:

1. **Given** the Wrap-up panel for today, **When** the member types a note and presses **Save**, **Then** the
   note is persisted under today's date key and the panel shows a "saved" indicator.
2. **Given** a note was saved for today, **When** the panel re-mounts (or the member returns later the same
   day), **Then** the saved text is read back into the textarea.
3. **Given** a note saved for one date, **When** the member views a different date, **Then** that date's entry
   is independent — an empty/different date shows no other day's text.
4. **Given** a note already exists for today, **When** the member edits and saves again, **Then** the entry is
   overwritten in place (the date appears exactly once in the list of journaled dates).
5. **Given** unsaved edits in the textarea, **When** the member is typing, **Then** the panel shows an
   "unsaved" indicator until Save is pressed.
6. **Given** entries exist for several dates, **When** the journaled dates are listed, **Then** they come back
   sorted ascending and each date with an entry appears once.

---

### Edge Cases

- **Task with an unparseable `due` value** (e.g. `"bad-date"`): treated as having no date and bucketed under
  **No date** — never dropped, never crashing the page (the My Day PARTITION property holds: every task lands
  in exactly one section).
- **Task due exactly at the day boundary** (start of today / start of tomorrow, UTC): the buckets are
  half-open intervals — `< start` is Overdue, `[start, end)` is Today, `>= end` is Upcoming — so a task at
  midnight UTC today is Today and a task at midnight UTC tomorrow is Upcoming.
- **My Day with zero tasks in a section**: the section renders an em-dash placeholder, not a blank.
- **Pomodoro ticks while idle or paused**: a no-op; remaining time is unchanged (the timer only advances
  while running).
- **Pomodoro remaining never goes out of range**: across arbitrarily many ticks, `remaining` stays within
  `[0, phase-duration]` for the current phase.
- **Journal write to one date bleeding into another**: impossible — each date is a separate store key; a
  write to one key never alters another.
- **Journal survives a reload / fresh runtime**: entries live in the local store, so a new `Journal` over the
  same store reads them back.
- **No localStorage available** (e.g. a non-browser runtime): the runtime falls back to an in-memory store,
  so the journal degrades to session-local rather than crashing.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The web app MUST provide a "My Day" page composed of three blocks — a today-task view, a focus
  timer, and a wrap-up journal — rendered at the `/myday` route.
- **FR-002**: `/` MUST redirect to `/myday`, making My Day the default landing route, and "My Day" MUST be
  the first item in the app-shell navigation.
- **FR-003**: The My Day view MUST bucket the member's tasks into exactly four sections — Overdue, Today,
  Upcoming, No date — relative to the current day, with every task appearing in exactly one section
  (PARTITION).
- **FR-004**: Bucketing MUST be computed by a pure `myDay(tasks, todayMs, dueField='due')` function that
  reads each task's due date and assigns it by half-open UTC-day intervals (`< start` → overdue, `[start,
  end)` → today, `>= end` → upcoming, missing/unparseable → noDate).
- **FR-005**: The `myDay` bucketer MUST live in the shared `@novaflow/view-blocks` package (a pure,
  dependency-free data→view-model transform) and be consumed by both the web view and mobile, with mobile
  re-exporting it rather than duplicating it.
- **FR-006**: The My Day view MUST source tasks from the existing tasks query (`useNodes('tasks')`) and MUST
  render a loading indicator while loading and an error banner on error — never a blank screen.
- **FR-007**: The My Day view MUST show each section's task count and an em-dash placeholder for an empty
  section.
- **FR-008**: The app MUST provide a Pomodoro focus timer whose entire transition logic is a pure reducer
  (`pomodoroReducer`) over an explicit `PomodoroState`, with the React component supplying only a 1-second
  tick while the status is running.
- **FR-009**: The Pomodoro MUST alternate a focus phase and a break phase, defaulting to 25 minutes focus and
  5 minutes break (`DEFAULT_POMODORO`).
- **FR-010**: The Pomodoro MUST keep `remaining` within `[0, phase-duration]` for the current phase at all
  times; a tick that reaches the end of a phase rolls into the next phase at that phase's full duration while
  staying running.
- **FR-011**: The Pomodoro MUST count a completed focus session exactly once, on the focus→break transition;
  break completions MUST NOT increment the count.
- **FR-012**: The Pomodoro MUST support start (idle→running), pause (running→paused), resume (paused→running),
  skip (advance to next phase), and reset (return to a fresh idle focus phase). A tick MUST be a no-op unless
  the status is running.
- **FR-013**: The Pomodoro UI MUST display the current phase, the remaining time formatted `MM:SS`
  (zero-padded), the contextual control (Start / Pause / Resume) plus Skip and Reset, and the running count
  of completed focus sessions.
- **FR-014**: The app MUST provide a private daily wrap-up journal — a `Journal` over the client
  `KeyValueStore` — that reads and writes a per-date text entry under a prefixed key
  (`novaflow:journal:<date>`).
- **FR-015**: Each journal date MUST be an independent entry: writing one date MUST NOT alter another; an
  overwrite MUST replace the entry in place; entries MUST survive a reload (read back by a fresh `Journal`
  over the same store).
- **FR-016**: The journal MUST expose the list of dates that have entries, sorted ascending.
- **FR-017**: The journal MUST be persisted to the same local store the runtime already uses for the offline
  queue (localStorage on web), and the runtime MUST expose it as `runtime.journal`.
- **FR-018**: The Wrap-up UI MUST default to the current UTC date, load that date's saved text on mount,
  show a saved/unsaved indicator, and persist the text on Save.
- **FR-019**: No surface in this feature MUST blank-screen on a load or error path (loading indicator, error
  banner, or em-dash placeholder instead).

### Key Entities *(include if feature involves data)*

- **ViewNode (task)**: the minimal node shape the view blocks consume — `id`, `type`, `properties`. My Day
  reads each task's `due` property (and `title` for display). Defined in `@novaflow/view-blocks`; the web
  app's graph nodes are structurally assignable to it.
- **MyDaySections**: the bucketed result — four `ViewNode[]` arrays: `overdue`, `today`, `upcoming`,
  `noDate`. A pure derivation, not stored.
- **PomodoroState**: the timer's full state — `phase` (`focus` | `break`), `status` (`idle` | `running` |
  `paused`), `remaining` (seconds), `completedFocus` (count), and `config` (`focusSeconds`, `breakSeconds`).
  Driven entirely by `pomodoroReducer`; not persisted (resets on reload).
- **Journal entry**: a private per-day note — a single text string keyed by date (`YYYY-MM-DD`) under the
  `novaflow:journal:` prefix in the local `KeyValueStore`. Device-local, not on the server.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of a member's tasks land in exactly one My Day section (overdue / today / upcoming /
  noDate); 0% are dropped or double-counted, including tasks with missing or unparseable due dates (the
  PARTITION invariant).
- **SC-002**: A signed-in member lands on a productivity surface (My Day) by default on every app load —
  where today the rate is 0% (the app landed on the board and had no productivity surface).
- **SC-003**: Across arbitrarily many Pomodoro ticks, `remaining` stays within `[0, phase-duration]` in 100%
  of states and a focus session is counted exactly once per focus completion (0% miscounts), proven by the
  POMODORO invariant test.
- **SC-004**: A journal note written for one date is read back unchanged after a reload in 100% of cases, and
  writing one date alters 0% of other dates, proven by the JOURNAL-PER-DATE invariant test.
- **SC-005**: No My Day / Focus / Wrap-up surface blank-screens on a load or error path: 100% of those paths
  render a loading indicator, error banner, or placeholder.

## Assumptions

- The single shared `myDay` implementation lives in `@novaflow/view-blocks`; the previous mobile-local copy
  (`apps/mobile/src/selectors/my-day.ts`) is reduced to a re-export so the mobile import path and its tests
  stay stable (no behavior change for mobile).
- "Today" is computed against the **current UTC day** (`startOfUtcDay`), injected as `todayMs` into `myDay`
  for deterministic testing; the web view passes `Date.now()` and the journal keys by the current UTC date.
- The Pomodoro timer's state is **not persisted** — it resets on reload. Persisting focus sessions across
  reloads is out of scope for this feature.
- The wrap-up journal is **device-local and private** by design (PRD §16's "private"): it is stored in the
  client's local `KeyValueStore` (localStorage on web), not synced to the server. Cross-device journal sync
  is out of scope.
- The journal reuses the runtime's existing local store (the same one backing the offline queue); no new
  storage port or schema is introduced — `Journal` is a thin wrapper over the existing `KeyValueStore` port.
- My Day sources tasks from the already-built `useNodes('tasks')` query; this feature adds no new server
  route, no new persistence, and no graph/edge changes.
- Safety invariants guarding this feature: **POMODORO** (the focus-timer state machine never lies — remaining
  stays in range, focus/break alternate, a focus session counts exactly once, ticks no-op unless running) and
  **JOURNAL-PER-DATE** (each day's entry is independent, overwrites in place, and survives reload), each
  proven by a named invariant test; plus the My Day **PARTITION** property carried into `view-blocks`
  (constitution Principle X — shared core, thin shells; Principle IX — never blank-screen on error).
