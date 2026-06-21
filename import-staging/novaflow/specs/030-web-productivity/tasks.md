# Tasks: Web Productivity — My Day, Focus/Pomodoro, Wrap-up Journal

**Feature Branch**: `030-web-productivity`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). Every task is complete — the feature is merged on `main`
(commit `0148e78`). Checkboxes reflect work that WAS performed.

**Input**: Design documents from `/specs/030-web-productivity/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). This feature ships **two** named safety invariants of its own —
**POMODORO** (`apps/web/src/lib/pomodoro.invariant.test.ts`) and **JOURNAL-PER-DATE**
(`apps/web/src/lib/journal.invariant.test.ts`) — plus the My Day **PARTITION** unit property in
`packages/view-blocks/src/my-day.unit.test.ts`. No DB-backed test applies (this feature touches no database).

**Organization**: Tasks are grouped by user story so each block could be implemented, tested, and shipped
independently. US1 (My Day landing) is the headline and the page that hosts the other two; US2 (Pomodoro) and
US3 (wrap-up journal) are independent blocks mounted on the same page.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the touched packages/apps are baseline-green and read the reuse surfaces before
extending them. No new package, no migration, no new dependency is introduced by this feature.

- [x] T001 Verify the baseline gate is green before changes: `pnpm turbo run typecheck lint build` and the
  Vitest `unit` + `invariants` projects at repo root, confirming `packages/view-blocks`, `apps/web`, and
  `apps/mobile` are all currently passing (no edits yet).
- [x] T002 [P] Read the reuse surfaces (no edits): `ViewNode` / `readDate` in
  `packages/view-blocks/src/types.ts`, the existing mobile bucketer in `apps/mobile/src/selectors/my-day.ts`
  (to be promoted), and the `useNodes` hook in `apps/web/src/hooks/use-nodes.ts`.
- [x] T003 [P] Read the client storage port `KeyValueStore` / `MemoryKeyValueStore` in
  `packages/api-client/src/storage.ts` and the web runtime in `apps/web/src/lib/runtime.ts` (where the local
  store is constructed and the journal will be exposed); read `apps/web/src/components/status.tsx`
  (`Loading` / `ErrorBanner`) and the theme so the new components reuse them.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Promote the shared `myDay` bucketer into `@novaflow/view-blocks` and expose `runtime.journal` —
the two cross-cutting moves the user-story UI depends on. No component work begins until the shared bucketer
exports cleanly and the runtime exposes the journal.

**⚠️ CRITICAL**: US1's view imports `myDay` from `@novaflow/view-blocks`, and US3's component reads
`runtime.journal` — both must exist before their pages are wired.

- [x] T004 [US1] Create `packages/view-blocks/src/my-day.ts`: the pure `myDay(tasks, todayMs, dueField='due')`
  bucketer + `MyDaySections` type, promoted from the mobile selector — `startOfUtcDay` + half-open UTC-day
  intervals assigning each task to exactly one of `overdue` / `today` / `upcoming` / `noDate` (PARTITION),
  reading dates via `readDate`. Pure and dependency-free. (FR-003, FR-004, FR-005; Principle X.)
- [x] T005 [US1] Export `{ myDay, type MyDaySections }` from `packages/view-blocks/src/index.ts`.
- [x] T006 [US1] Replace the local copy in `apps/mobile/src/selectors/my-day.ts` with a re-export
  `export { myDay, type MyDaySections } from '@novaflow/view-blocks'` so the mobile import path and its tests
  stay stable (no behavior change for mobile). (FR-005.)
- [x] T007 [US3] Edit `apps/web/src/lib/runtime.ts` to construct a `Journal` over the same local `KeyValueStore`
  the offline queue uses and expose it on the `Runtime` as `journal`. (FR-017.)

**Checkpoint**: `@novaflow/view-blocks` exports `myDay`, mobile re-exports it, and `runtime.journal` exists.
User-story UI can begin.

---

## Phase 3: User Story 1 - Start the day on My Day (Priority: P1) 🎯 MVP

**Goal**: Make My Day the app's default landing — four task sections (Overdue / Today / Upcoming / No date)
over the existing tasks query, with loading/error states and per-section counts — and route `/` to it.

**Independent Test**: Sign in with tasks spanning past / today / future / no-due, load the app, and confirm
it lands on `/myday` with each task under exactly one section and the counts matching.

### Tests for User Story 1

- [x] T008 [P] [US1] **PARTITION property** — add `packages/view-blocks/src/my-day.unit.test.ts`: buckets by
  due relative to today, and PARTITION (every task — including an unparseable due date — lands in exactly one
  section, total count preserved). (FR-003, FR-004, SC-001.)
- [x] T009 [P] [US1] Add the My Day page render test to
  `apps/web/src/components/my-day-page.unit.test.tsx`: an undated task resolves through the query into the My
  Day "No date" section, and the page also shows the Focus panel, the timer (`time remaining`), and the
  journal (`Wrap-up journal`). (FR-001, FR-006.)
- [x] T010 [P] [US1] Update `apps/web/src/app.unit.test.tsx`: signed in, the app "lands on My Day" — the app
  shell nav is present and an undated task resolves into the My Day "No date" section (was: "renders the
  board"). (FR-002.)

### Implementation for User Story 1

- [x] T011 [US1] Create `apps/web/src/components/my-day-view.tsx`: source tasks from `useNodes('tasks')`,
  render `<Loading>` while loading and `<ErrorBanner>` on error (never blank-screen), compute
  `myDay(data ?? [], Date.now())`, and render the four sections in order (Overdue / Today / Upcoming / No
  date) with each section's count and an em-dash placeholder when empty, each task shown by its `title`.
  (FR-003, FR-006, FR-007, FR-019; Principle IX.)
- [x] T012 [US1] Create `apps/web/src/components/my-day-page.tsx`: a two-column grid composing `MyDayView`
  (wide) with `PomodoroTimer` (Focus) and `WrapUpJournal` (Wrap-up) in panels. (FR-001.)
- [x] T013 [US1] Edit `apps/web/src/components/app-shell.tsx`: add `['/myday', 'My Day']` as the FIRST nav
  item, add the `/myday` route rendering `<MyDayPage />`, and redirect `/` → `/myday` (replacing the previous
  `/board` default). (FR-002.)
- [x] T014 [US1] Run the US1 tests (T008–T010) green and confirm the gate stays green.

**Checkpoint**: My Day is the default landing, partitions tasks into four sections, and never blank-screens —
the MVP. The page is ready to host the Focus and Wrap-up blocks.

---

## Phase 4: User Story 2 - Focus with a Pomodoro timer (Priority: P1)

**Goal**: A Pomodoro focus timer driven by a pure reducer — focus↔break alternation (25/5 defaults), session
counting, start/pause/resume/skip/reset — with the React layer supplying only a 1-second tick while running.

**Independent Test**: Drive the reducer: start, let focus elapse, confirm it rolls into break at the break
duration with the focus count +1; confirm ticks no-op while idle/paused; confirm reset returns to fresh focus.

### Tests for User Story 2

- [x] T015 [P] [US2] **NAMED SAFETY INVARIANT — POMODORO** — add
  `apps/web/src/lib/pomodoro.invariant.test.ts`: starts idle in focus at full duration; ignores ticks while
  not running; ticks down then rolls focus→break counting exactly one focus session and stays running;
  alternates phases counting only focus completions; `remaining` never goes negative or exceeds the phase
  duration across 50 ticks; pause/resume gate ticks; reset returns to fresh focus; defaults are 25/5 minutes.
  (FR-008–FR-012, SC-003; Principles I & X.)
- [x] T016 [P] [US2] Add the Pomodoro component test to `apps/web/src/components/my-day-page.unit.test.tsx`:
  the timer starts idle showing "Start"; clicking Start transitions to running and shows "Pause". (FR-012,
  FR-013.)

### Implementation for User Story 2

- [x] T017 [US2] Create `apps/web/src/lib/pomodoro.ts`: the pure state machine — `PomodoroConfig` /
  `PomodoroState` / `PomodoroPhase` / `PomodoroStatus` / `PomodoroAction`, `DEFAULT_POMODORO` (1500/300),
  `initPomodoro`, the `pomodoroReducer` (start/pause/resume/reset/skip/tick with `advance` counting a focus
  session on focus→break and a tick no-op unless running, keeping `remaining` in `[0, phase-duration]`), and
  `formatClock(seconds)` → `MM:SS`. (FR-008–FR-013.)
- [x] T018 [US2] Create `apps/web/src/components/pomodoro-timer.tsx`: `useReducer(pomodoroReducer, ...,
  initPomodoro)`, a `useEffect` 1-second `setInterval` tick gated on `status === 'running'` (cleared on
  pause/unmount), rendering the phase, `formatClock(remaining)` (with `aria-label="time remaining"`), the
  contextual Start/Pause/Resume control plus Skip and Reset, and the completed-focus count. (FR-008, FR-013.)
- [x] T019 [US2] Run the US2 tests (T015–T016) green and confirm the gate stays green.

**Checkpoint**: The Focus panel runs a deterministic, in-range, correctly-counting Pomodoro that no-ops while
idle/paused — the POMODORO invariant holds (SC-003).

---

## Phase 5: User Story 3 - Write a private daily wrap-up (Priority: P2)

**Goal**: A private per-day wrap-up note persisted to the local store under a prefixed date key, read back on
return, with each date independent, overwrites in place, and entries surviving reload.

**Independent Test**: Write a date, read it back; write a different date and confirm the first is unchanged;
overwrite the same date and confirm in-place replacement; construct a fresh `Journal` over the same store and
confirm the note persists.

### Tests for User Story 3

- [x] T020 [P] [US3] **NAMED SAFETY INVARIANT — JOURNAL-PER-DATE** — add
  `apps/web/src/lib/journal.invariant.test.ts` (over a `MemoryKeyValueStore`): reads back what was written for
  a date while other dates stay empty (independent); overwrites in place; persists across a reload (new
  `Journal`, same store); lists dates with entries, sorted. (FR-014–FR-016, SC-004; Principles I & X.)
- [x] T021 [P] [US3] Add the journal-save component test to
  `apps/web/src/components/my-day-page.unit.test.tsx`: typing into the textarea and clicking Save persists the
  text to the runtime store (read back via `runtime.journal.dates()` / `read`). (FR-018.)

### Implementation for User Story 3

- [x] T022 [US3] Create `apps/web/src/lib/journal.ts`: the `Journal` class over a `KeyValueStore` with a
  `novaflow:journal:` prefix — `read(date)` (defaulting missing to `''`), `write(date, text)`, and `dates()`
  (keys under the prefix, stripped and sorted). (FR-014, FR-015, FR-016, FR-017.)
- [x] T023 [US3] Create `apps/web/src/components/wrap-up-journal.tsx`: default to today's UTC date key, load
  that date's saved text on mount via `runtime.journal.read` (guarding against a stale async set), an
  `aria-label="Wrap-up journal"` textarea with a saved/unsaved indicator, and a Save button persisting via
  `runtime.journal.write`. (FR-018.)
- [x] T024 [US3] Run the US3 tests (T020–T021) green and confirm the gate stays green.

**Checkpoint**: A member can keep a private, per-day wrap-up that survives reload and never bleeds one day
into another — the JOURNAL-PER-DATE invariant holds (SC-004).

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification across the three blocks.

- [x] T025 [P] Confirm every surface in this feature renders a loading indicator, error banner, or em-dash
  placeholder on its load/error paths and none blank-screens (My Day loading/error, empty sections); the
  Pomodoro and journal have no remote dependency. (SC-005; Principle IX.)
- [x] T026 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects — green at merge (54 tasks, 160 unit/integration, 96 invariants).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. T004/T005 (promote + export `myDay`) BLOCK US1's view import;
  T006 (mobile re-export) keeps mobile green; T007 (expose `runtime.journal`) BLOCKS US3's component.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs the shared `myDay` export). It also
  composes the page that hosts US2/US3 (`my-day-page.tsx`), but the timer and journal blocks themselves can
  be built in parallel.
- **User Story 2 (Phase 4, P1)**: Depends only on Setup for its pure reducer; its component is mounted into
  the US1 page (`my-day-page.tsx` references `PomodoroTimer`).
- **User Story 3 (Phase 5, P2)**: Depends on Foundational T007 (`runtime.journal`); its component is mounted
  into the US1 page (`my-day-page.tsx` references `WrapUpJournal`).
- **Polish (Phase 6)**: Depends on all three stories being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Foundational; hosts US2/US3 on its page.
- **US2 (P1)**: Independent pure reducer; mounted on the US1 page.
- **US3 (P2)**: Needs `runtime.journal`; mounted on the US1 page.

### Within Each User Story

- Tests were written alongside the pure logic and asserted before the components were wired.
- Shared/lib logic before its component: `my-day.ts` before `my-day-view.tsx`; `pomodoro.ts` before
  `pomodoro-timer.tsx`; `journal.ts` before `wrap-up-journal.tsx`.
- The composing page (`my-day-page.tsx`) and the shell route (`app-shell.tsx`) land after the three
  components exist.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]).
- **Foundational**: T004/T005 (view-blocks) and T007 (web runtime) touch different packages — parallel; T006
  (mobile) follows T004/T005.
- **Cross-story**: the three pure modules (`my-day.ts`, `pomodoro.ts`, `journal.ts`) and their tests each
  touch different files and were built in parallel; only the composing `my-day-page.tsx` and `app-shell.tsx`
  serialize on the three components existing.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (promote `myDay`, expose `journal`) → Phase 3 US1.
2. STOP and VALIDATE: the app lands on `/myday` and partitions tasks into four sections without
   blank-screening.
3. Ship — the web app finally has a productivity landing surface.

### Incremental Delivery

1. Setup + Foundational → shared `myDay` + `runtime.journal` ready.
2. US1 → test independently → ship (My Day landing).
3. US2 → test independently → ship (Focus timer on the page).
4. US3 → test independently → ship (Wrap-up journal on the page).

### Named Safety Invariants

- **POMODORO** — `apps/web/src/lib/pomodoro.invariant.test.ts` (T015): the focus-timer state machine never
  lies (in-range remaining, focus/break alternation, one-count-per-focus, tick no-op unless running).
- **JOURNAL-PER-DATE** — `apps/web/src/lib/journal.invariant.test.ts` (T020): each day's entry is
  independent, overwrites in place, and survives reload.
- Plus the My Day **PARTITION** unit property — `packages/view-blocks/src/my-day.unit.test.ts` (T008): every
  task lands in exactly one section. (Constitution Principles I, IX, X.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO server route, and NO graph/edge change — it is
  frontend-only pure logic + thin React presentation, with one shared-package promotion that *reduces*
  duplication.
- The wrap-up journal is device-local and private by design (PRD §16): persisted to the client's local
  `KeyValueStore`, never to the server.
- The Pomodoro state is in-memory only (resets on reload); persisting sessions across reloads is out of scope.
- Tests ship in the `unit` and `invariants` Vitest projects; no DB-backed test applies. The full gate was
  green at merge (commit `0148e78`).
