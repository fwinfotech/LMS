# Feature Specification: Mobile Expansion — Optimistic Offline Rendering & Multi-Screen Shell

**Feature Branch**: `034-mobile-expansion`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Optimistic offline rendering + multi-screen navigation shell for the mobile app (Frontend Art. 4). Closes the report caveat 'mobile is only the core + one reference screen.' Surface the queued (unsynced) offline writes through the api-client, merge them with server tasks deduped by the client-minted id so an offline create renders instantly and shows exactly once after the server confirms it, and grow the bare React Native shell into a three-screen app (My Day · Board · Capture) wired to the shared gated core."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's mobile app is bare React Native reusing the shared, framework-agnostic packages
  (@novaflow/api-client, @novaflow/view-blocks) over the existing sync-server. The tested mobile
  CORE (SyncEngine offline-first writes, AsyncStorage adapter, myDay bucketing) already shipped in
  029-mobile-foundation, but the device shell was a single reference screen and an offline write,
  once queued, was invisible until it synced. This feature makes queued writes a first-class,
  renderable thing: the api-client exposes the pending (unsynced) mutations, a pure mobile selector
  merges them with server tasks deduped by the client-minted id, and the RN shell grows to three
  screens that render that merge with a "pending" flag. Every slice is independently testable.
-->

### User Story 1 - See an offline-created task instantly, exactly once (Priority: P1)

A mobile member captures a task while offline (or before the write round-trips to the server). Today
the write is queued by the offline `SyncEngine`, but the queued mutation is invisible to the UI — the
member sees nothing until the queue flushes and the server confirms, so capturing offline feels broken.
This story surfaces the queued (not-yet-synced) writes through the api-client and merges them with the
server's tasks, deduped by the client-minted id, so the offline create renders immediately as a
"pending" card and — crucially — collapses into a single confirmed card (losing the pending flag) once
the server acknowledges it. It never double-renders as both a pending and a confirmed card.

**Why this priority**: This is the core offline-first UX promise (frontend constitution Art. 4) and the
named safety invariant of the feature (**OPTIMISTIC-DEDUP**). Without it, optimistic rendering would
either hide offline work or duplicate it on sync — both are worse than no optimistic rendering. It is
the foundation every screen in this feature renders on, so it is the MVP.

**Independent Test**: Build a pending `createNode` Task mutation (client-minted id) and merge it with an
empty server set — confirm exactly one task, flagged `pending: true`. Then merge the same mutation with
a server task carrying the same id — confirm exactly one task, flagged `pending: false`, and that the
server's copy wins (its properties are the ones shown). Both are proven by the named invariant test.

**Acceptance Scenarios**:

1. **Given** a queued offline `createNode` mutation for a Task with client-minted id `k1` and no server
   task of that id, **When** the tasks are merged for display, **Then** exactly one task appears, with
   id `k1` and `pending: true`.
2. **Given** the same queued mutation `k1` AND a server task also carrying id `k1`, **When** the tasks
   are merged, **Then** exactly one task appears (not two), it is flagged `pending: false`, and the
   server copy's properties win over the queued twin's.
3. **Given** a server task `s1` and an unconfirmed queued task `k1`, **When** merged, **Then** both
   appear: `s1` flagged not-pending and `k1` appended and flagged pending — the server tasks come first
   in stable order, followed only by the still-unconfirmed optimistic ones.
4. **Given** a queue containing a `createNode` Task, a `createNode` of a non-Task type (e.g. `Epic`),
   and a `createEdge` mutation, **When** the optimistic tasks are extracted, **Then** only the Task
   create surfaces — edges and non-Task node creates are ignored.
5. **Given** a queued Task create whose input carries no explicit `id`, **When** the optimistic task is
   extracted, **Then** it falls back to the mutation's queue key as its id (so it still renders and can
   still dedupe against the server once confirmed under that key).

---

### User Story 2 - Work across My Day, Board, and Capture on the device (Priority: P1)

A mobile member wants more than one reference screen: a "My Day" agenda bucketed by due date, a Kanban
"Board" grouped by status, and a "Capture" box to add a task in one tap. This story grows the bare React
Native shell (`native/App.tsx`) from a single screen into a tabbed three-screen app, each screen wired
straight to the shared gated core — `myDay()` and `buildKanban()` from `@novaflow/view-blocks` and the
optimistic `mergeTasks()` from the mobile core — so the device renders the same view-models the web app
does, including the optimistic merge from Story 1.

**Why this priority**: It closes the explicit report caveat that "mobile is only the core + one reference
screen." It is P1 alongside Story 1 because the shell is what makes the optimistic merge visible to a
human; the two ship together. The shell carries no new logic — it is presentation over the gated core
(constitution Principle X) — so it is independently demonstrable on device.

**Independent Test**: Run the shell on device/Metro, tap between the three tabs, and confirm: My Day
shows the tasks bucketed into Overdue / Today / Upcoming / No date; Board shows them as Kanban columns
by status; Capture adds a task that appears immediately (pending) and resolves to confirmed after sync.
(The shell itself is excluded from the static CI gate — see Edge Cases / Assumptions — but every
view-model it renders is node-tested in the gated core.)

**Acceptance Scenarios**:

1. **Given** the app is open, **When** the member taps the My Day / Board / Capture tabs, **Then** the
   active tab switches and the corresponding screen renders without leaving the app.
2. **Given** tasks exist (server and/or pending), **When** the member views My Day, **Then** the tasks
   are bucketed into Overdue, Today, Upcoming, and No date sections (each labelled with its count) via
   the shared `myDay()` selector.
3. **Given** tasks exist, **When** the member views Board, **Then** the tasks are laid out as horizontal
   Kanban columns grouped by status (`open`, `in_progress`, `blocked`, `done`) via `buildKanban()`.
4. **Given** the member types a title in Capture and taps Add task, **When** they confirm, **Then** a
   Task is created through the offline-first `SyncEngine.createTask` (status `open`, due now) and the
   input clears; the new task appears immediately on My Day / Board with a "pending" marker until it
   syncs.
5. **Given** any task is rendered, **When** it is still queued (unsynced), **Then** its row shows a
   "pending" marker; once confirmed by the server, the marker disappears and the task is shown once.
6. **Given** there are queued mutations, **When** the member looks at the header, **Then** it shows an
   "N pending" count (amber); when the queue is empty it shows "synced" (green).

---

### Edge Cases

- **Offline refresh**: when the device cannot reach the server, the task query fails silently and the
  shell keeps its last server snapshot rather than blanking; the pending mutations are still read from
  the local store, so offline captures stay visible (`native/App.tsx` `refresh()` swallows the query
  error and always re-reads `pendingMutations()`).
- **Dropped-ack replay**: a queued create that was applied server-side but whose ack was lost replays
  under the same client-minted id (idempotency-keyed by the offline queue) and therefore dedupes to one
  card on the next read — it never resurrects as a second pending card. (Covered by the queue's
  exactly-once replay; this feature's merge is the rendering half of that guarantee.)
- **Queued create with no explicit id**: `optimisticTasks()` falls back to the mutation's queue key as
  the id, so the card still renders and still has a stable join key for later dedupe.
- **Non-Task / edge mutations in the queue**: `optimisticTasks()` filters to `createNode` mutations of
  type `Task` only — queued edges and non-Task node creates are not rendered as tasks.
- **Server and queue disagree on content**: when the same id exists in both, the server copy wins
  (its properties are shown, pending cleared) — the queued optimistic copy is dropped, never merged
  field-by-field.
- **Empty state**: with no server tasks and no pending mutations, the merge returns an empty list and
  each screen renders its empty sections/columns without error.
- **Native toolchain absent**: the `native/` RN shell imports `react-native` and AsyncStorage, which
  need Metro + Xcode/Android SDK; it is therefore excluded from the static gate (`tsconfig`/`eslint`/
  `build`) by design, while the logic it renders lives in the gated, node-tested `src/` core.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The api-client `SyncEngine` MUST expose the queued (not-yet-synced) mutations as a list,
  so a client can render optimistic offline state. (`SyncEngine.pendingMutations()` delegating to the
  offline queue's `pending()`.)
- **FR-002**: The mobile core MUST provide a pure selector that extracts the queued offline Task creates
  as renderable view nodes, each flagged `pending: true`. (`optimisticTasks(mutations)`.)
- **FR-003**: The optimistic-task selector MUST include ONLY `createNode` mutations whose input type is
  `Task`; it MUST ignore `createEdge` mutations and `createNode` mutations of other types.
- **FR-004**: When a queued Task create has no explicit `id` in its input, the selector MUST fall back to
  the mutation's queue `key` as the optimistic task's id.
- **FR-005**: The mobile core MUST provide a pure merge that combines server tasks with the queued
  optimistic tasks, deduped by id. (`mergeTasks(serverTasks, mutations)`.)
- **FR-006**: In the merge, a task confirmed by the server MUST win over its queued twin of the same id:
  it is shown EXACTLY ONCE, flagged `pending: false`, and the server copy's properties are the ones
  rendered (not merged with the queued copy). This is the named **OPTIMISTIC-DEDUP** safety invariant.
- **FR-007**: In the merge, server tasks MUST be flagged `pending: false` and come first in stable order;
  only the still-unconfirmed optimistic tasks MUST be appended after, each flagged `pending: true`.
- **FR-008**: A queued offline Task create with no matching server task MUST render exactly once, flagged
  `pending: true`, so an offline capture is visible immediately.
- **FR-009**: The optimistic merge and selector MUST live in the shared, framework-agnostic mobile core
  (`apps/mobile/src`), depend only on `@novaflow/api-client` (`QueuedMutation`) and
  `@novaflow/view-blocks` (`ViewNode`), and be exported from the mobile package entrypoint for reuse by
  the shell. (No React/RN dependency; node-testable.)
- **FR-010**: The optimistic view-task type MUST extend the shared `ViewNode` with a boolean `pending`
  flag, so the same value flows through the shared `myDay()` and `buildKanban()` view-models unchanged.
- **FR-011**: The React Native shell MUST present three screens — My Day, Board, and Capture — reachable
  via tabs, all wired to the shared gated core.
- **FR-012**: The My Day screen MUST bucket the merged tasks into Overdue / Today / Upcoming / No date
  via the shared `myDay()` selector, each section labelled with its count.
- **FR-013**: The Board screen MUST render the merged tasks as Kanban columns grouped by status
  (`open`, `in_progress`, `blocked`, `done`) via the shared `buildKanban()` selector.
- **FR-014**: The Capture screen MUST create a Task through the offline-first `SyncEngine.createTask`
  (status `open`, due now), clear the input on submit, and block submission of an empty title.
- **FR-015**: Every rendered task that is still queued MUST display a "pending" marker, which MUST
  disappear once the server confirms it (driven entirely by the merge's `pending` flag, FR-006/FR-008).
- **FR-016**: The shell header MUST display the number of pending mutations ("N pending", amber) or
  "synced" (green) when the queue is empty, and MUST re-render on `SyncEngine` change notifications
  (`subscribe`).
- **FR-017**: When the server task query fails (offline), the shell MUST keep its last server snapshot
  rather than blank the screen, and MUST still read and render the local pending mutations.
- **FR-018**: The `native/` RN shell MUST remain excluded from the static CI gate (`tsconfig`/`eslint`/
  `build`) because it requires the native toolchain (Metro + Xcode/Android SDK); the logic it renders
  MUST live in the gated, node-tested `src/` core. (Documented in `apps/mobile/README.md`.)

### Key Entities *(include if feature involves data)*

- **QueuedMutation** (api-client): a persisted, not-yet-synced write in the offline queue — a `key`
  (the natural / client-minted id, also the Idempotency-Key), a `spec` (`createNode` / `createEdge` /
  `commitOp`), a `createdAt`, and an `attempts` count. `pendingMutations()` returns these; the
  optimistic selectors read the `createNode`-Task subset.
- **OptimisticTask** (mobile core): a `ViewNode` (`id`, `type`, `properties`) plus a `pending: boolean`
  flag. The unit the shell renders; produced by `optimisticTasks()` and `mergeTasks()`, consumed by
  `myDay()` and `buildKanban()` unchanged.
- **ViewNode** (view-blocks): the minimal, dependency-free node shape (`id`, `type`, `properties`) the
  shared view-models consume; `OptimisticTask` extends it.
- **MyDaySections** (view-blocks): the bucketed view-model — `overdue` / `today` / `upcoming` / `noDate`
  arrays — that the My Day screen renders, every task in exactly one section (PARTITION).
- **KanbanView / KanbanColumn** (view-blocks): the status-grouped column view-model the Board screen
  renders.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An offline-created Task renders in the UI immediately (before any server round-trip) in
  100% of cases, flagged pending — up from 0% (today a queued write is invisible until it syncs).
- **SC-002**: A Task that is both queued and server-confirmed (same client-minted id) is shown EXACTLY
  ONCE — never as both a pending card and a confirmed card — in 100% of merge cases, with the server
  copy's content winning (proven by the named OPTIMISTIC-DEDUP invariant, 5 invariant assertions).
- **SC-003**: The optimistic selector surfaces only Task node-creates: 0% of queued edges or non-Task
  node-creates render as tasks.
- **SC-004**: The mobile app exposes three working screens (My Day, Board, Capture), up from one
  reference screen — closing the report caveat.
- **SC-005**: The optimistic merge/selector code is 100% in the framework-agnostic, node-tested mobile
  core (no React/RN import) and runs green on every gate; the device shell that renders it requires zero
  additional logic (presentation only).
- **SC-006**: The shell never blank-screens on an offline read: when the server query fails it retains
  the last snapshot and still shows pending captures, in 100% of offline-refresh cases.

## Assumptions

- This feature builds on the already-shipped mobile core (029-mobile-foundation): `SyncEngine`
  (offline-first writes, OFFLINE-REPLAY), `AsyncStorageKeyValueStore`, and `myDay()`. It adds the
  optimistic merge and grows the shell; it does not re-implement the offline queue or the sync engine.
- The offline queue's exactly-once replay (idempotency-keyed by the client-minted id) is the WRITE
  guarantee; this feature provides the matching READ/RENDER guarantee (dedupe by the same id). The two
  together make an offline create show once across the full create → sync lifecycle.
- The optimistic merge is Task-scoped: only `createNode` Task mutations are surfaced. Optimistic
  rendering of queued edges, non-Task nodes, or `commitOp` doc edits is out of scope for this feature.
- "Server wins on conflict" is a whole-record win by id (the queued optimistic copy is dropped once the
  server has the id), not a field-level CRDT merge — collaborative content convergence is the CRDT
  layer's concern, not this selector's.
- The `native/App.tsx` shell is the reference device wiring and is intentionally EXCLUDED from the static
  CI gate (no native toolchain in CI); RN/Expo device packaging is a deferred follow-up per the roadmap
  and `apps/mobile/README.md`. The shell adds no logic not already gated in `src/`.
- The shell points at the dev sync-server (`http://localhost:3100`) with a dev/stand-in
  `MemoryAuthProvider` principal; real auth wiring on device is out of scope for this feature.
- Safety invariant guarding this feature: **OPTIMISTIC-DEDUP** — an offline-created task renders
  instantly and shows EXACTLY ONCE once the server confirms it (same client-minted id), never duplicated
  as a pending + a confirmed card. Proven by a named invariant test (constitution Principles I, VI, X).
