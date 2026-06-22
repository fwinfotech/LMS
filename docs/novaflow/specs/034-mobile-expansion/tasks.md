# Tasks: Mobile Expansion — Optimistic Offline Rendering & Multi-Screen Shell

**Feature Branch**: `034-mobile-expansion`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is implemented and merged to `main`; every task
below is complete.

**Input**: Design documents from `/specs/034-mobile-expansion/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit
coverage (Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**OPTIMISTIC-DEDUP** — an offline-created task renders instantly but shows EXACTLY ONCE once the server
confirms it (same client-minted id), never duplicated as a pending + a confirmed card — proven by
`apps/mobile/src/selectors/optimistic.invariant.test.ts` (5 assertions; constitution Principles I, VI,
X). The `native/App.tsx` shell is excluded from the static gate (no native toolchain in CI) and is
validated by manual on-device smoke; every view-model it renders is node-tested in the gated `src/`
core.

**Organization**: Tasks are grouped by user story so each story can be implemented, tested, and shipped
independently. US1 (optimistic offline rendering) is the foundation — the api-client accessor + the pure
merge selector — and is the MVP. US2 (multi-screen shell) is presentation over that core; the two ship
together.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the workspace builds and the surfaces this feature extends/reuses are baseline-
green before touching them. No new package, no migration, no new dependency is introduced.

- [x] T001 Verify baseline gate is green before changes: run `pnpm turbo run typecheck lint build` and
  the Vitest `unit` + `integration` + `invariants` projects at repo root, confirming `apps/mobile` and
  `packages/api-client` are currently passing (no edits yet).
- [x] T002 [P] Confirm reuse surfaces exist and read their signatures (no edits): the offline queue
  read `OfflineMutationQueue.pending()` and the `QueuedMutation` / `MutationSpec` shapes in
  `packages/api-client/src/offline-queue.ts`; the `SyncEngine` (with `subscribe()`) in
  `packages/api-client/src/sync-engine.ts`; the mobile `SyncEngine` subclass (`createTask`) in
  `apps/mobile/src/sync/sync-engine.ts` and `AsyncStorageKeyValueStore` in
  `apps/mobile/src/storage/async-storage.ts` (both from 029-mobile-foundation).
- [x] T003 [P] Confirm view-model reuse surfaces (no edits): `ViewNode` in
  `packages/view-blocks/src/types.ts`, `myDay`/`MyDaySections` in `packages/view-blocks/src/my-day.ts`
  (re-exported via `apps/mobile/src/selectors/my-day.ts`), and `buildKanban`/`KanbanView`/`KanbanColumn`
  in `packages/view-blocks/src/kanban.ts`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Expose the offline queue's not-yet-synced mutations through the shared engine — the single
shared-package change that the mobile optimistic selector (US1) and the shell (US2) both depend on. No
user-story work begins until this read accessor exists.

**⚠️ CRITICAL**: The mobile selector and the shell cannot read optimistic state until
`SyncEngine.pendingMutations()` exists. This is shared foundation.

- [x] T004 [US1] Add `pendingMutations(): Promise<QueuedMutation[]>` to `SyncEngine` in
  `packages/api-client/src/sync-engine.ts` as a one-line delegate to the existing
  `OfflineMutationQueue.pending()`; import the `QueuedMutation` type from `./offline-queue`. Add NO new
  persistence logic — this is a read accessor over the existing queue. (FR-001; Principles VI, X.)

**Checkpoint**: The shared engine exposes the queued mutations and typechecks. The mobile core can
build on it.

---

## Phase 3: User Story 1 - See an offline-created task instantly, exactly once (Priority: P1) 🎯 MVP

**Goal**: Make queued offline writes renderable. Surface the queued `createNode`-Task mutations as
optimistic `ViewNode`s flagged `pending`, and merge them with the server tasks deduped by the client-
minted id so an offline create renders immediately as a pending card and collapses to exactly one
confirmed card (server wins) once the server has the same id.

**Independent Test**: Build a pending `createNode` Task mutation (client-minted id) and merge it with
an empty server set — confirm exactly one task, `pending: true`. Then merge the same mutation with a
server task carrying the same id — confirm exactly one task, `pending: false`, server copy's properties
shown. Proven by the named invariant test.

### Tests for User Story 1 ⚠️ (written FIRST, failed before implementation)

- [x] T005 [US1] **NAMED SAFETY INVARIANT** — **OPTIMISTIC-DEDUP**: add
  `apps/mobile/src/selectors/optimistic.invariant.test.ts` (Vitest `invariants` project) with 5
  assertions over `optimisticTasks`/`mergeTasks`: (a) extracts queued Task creates, ignoring `createEdge`
  and non-Task `createNode` (FR-003); (b) falls back to the mutation `key` when the input has no `id`
  (FR-004); (c) shows a queued task once, `pending: true`, when the server has not confirmed it (FR-008);
  (d) dedupes a task that is both queued and server-confirmed — server wins, shown exactly once,
  `pending: false`, server copy's properties (FR-006); (e) marks server tasks `pending: false` first and
  appends only the still-unconfirmed optimistic ones, `pending: true` (FR-007). (SC-002, SC-003;
  Principles I, VI, X.)

### Implementation for User Story 1

- [x] T006 [US1] Create `apps/mobile/src/selectors/optimistic.ts` exporting the `OptimisticTask`
  interface (`ViewNode` + `pending: boolean`, FR-010) and `optimisticTasks(mutations)`: iterate the
  queued mutations, keep ONLY `spec.kind === 'createNode'` with `input.type === 'Task'` (FR-003), and
  push an `OptimisticTask` with `id = input.id ?? key` (FR-004), `type: 'Task'`,
  `properties: input.properties ?? {}`, `pending: true` (FR-002, FR-008). Import types only from
  `@novaflow/api-client` (`QueuedMutation`) and `@novaflow/view-blocks` (`ViewNode`) — NO React/RN
  import (FR-009; Principle X).
- [x] T007 [US1] In the same `apps/mobile/src/selectors/optimistic.ts`, implement
  `mergeTasks(serverTasks, mutations)`: build a `Set` of server ids, map server tasks to
  `{ ...t, pending: false }` (server-first, stable order, FR-007), then append each `optimisticTasks()`
  entry whose id is NOT already seen — so a confirmed task shows once with the server copy's properties
  (server wins, FR-006) and an unconfirmed one is appended `pending: true` (FR-005, FR-008).
- [x] T008 [US1] Export the new API from the mobile package entrypoint in `apps/mobile/src/index.ts`:
  `export { mergeTasks, type OptimisticTask, optimisticTasks } from './selectors/optimistic';` so the
  shell (US2) and any future consumer reuse the gated core. (FR-009; Principle X.)
- [x] T009 [US1] Run the US1 invariant test (T005) green and confirm the baseline gate
  (`pnpm turbo run typecheck lint build` + Vitest unit/integration/invariants) stays green.

**Checkpoint**: An offline-created task renders immediately and shows exactly once after the server
confirms it — the MVP. The optimistic merge is in the gated, node-tested core, ready for any screen.

---

## Phase 4: User Story 2 - Work across My Day, Board, and Capture on the device (Priority: P1)

**Goal**: Grow the bare RN shell (`apps/mobile/native/App.tsx`) from one reference screen into a tabbed
three-screen app — My Day (bucketed by due date), Board (Kanban by status), Capture (offline add) —
each wired straight to the shared gated core, rendering the US1 optimistic merge with a "pending"
marker. Closes the report caveat "mobile is only the core + one reference screen."

**Independent Test**: Run the shell on device/Metro, tap between the three tabs, and confirm: My Day
buckets tasks into Overdue / Today / Upcoming / No date; Board shows Kanban columns by status; Capture
adds a task that appears immediately (pending) and resolves to confirmed after sync. (The shell is
excluded from the static gate — see plan / spec Assumptions — but every view-model it renders is node-
tested in the gated core.)

**Reuses**: US1's `mergeTasks`/`OptimisticTask` from `apps/mobile/src`; `myDay()` and `buildKanban()`
from `@novaflow/view-blocks`; the mobile `SyncEngine` (`createTask`, `pendingMutations`, `subscribe`)
and `AsyncStorageKeyValueStore` from 029-mobile-foundation; `NovaFlowClient` + `MemoryAuthProvider` from
`@novaflow/api-client`. No new logic beyond presentation.

### Implementation for User Story 2

- [x] T010 [US2] Rework `apps/mobile/native/App.tsx` engine + state wiring: construct a
  `NovaFlowClient` (dev `MemoryAuthProvider` principal, `http://localhost:3100`) and the mobile
  `SyncEngine` over `AsyncStorageKeyValueStore`; hold `server` (queried tasks) and `pending`
  (`QueuedMutation[]`) state; compute `tasks = mergeTasks(server, pending)` (FR-015 driven entirely by
  the merge `pending` flag). (FR-011.)
- [x] T011 [US2] Implement `refresh()` in `apps/mobile/native/App.tsx`: query `client.query('tasks')`
  inside a `try/catch` that SWALLOWS the error and keeps the last `server` snapshot on failure (offline,
  no blank screen), then ALWAYS `setPending(await sync.pendingMutations())` so offline captures stay
  visible; call `refresh()` on mount and re-run it on `SyncEngine.subscribe()` change notifications.
  (FR-016, FR-017, SC-006; Principle IX.)
- [x] T012 [US2] Add the tab shell + header to `apps/mobile/native/App.tsx`: a three-tab switcher
  (My Day · Board · Capture) that swaps the active screen without leaving the app (FR-011), and a header
  badge showing `${pending.length} pending` in amber or `synced` in green when the queue is empty
  (FR-016).
- [x] T013 [US2] Add the `MyDayScreen` to `apps/mobile/native/App.tsx`: bucket the merged `tasks` via
  the shared `myDay(tasks, Date.now())` into Overdue / Today / Upcoming / No date sections, each labelled
  with its count, rendering each row through a shared `TaskRow` that shows a "pending" marker when
  `task.pending` (FR-012, FR-015).
- [x] T014 [US2] Add the `BoardScreen` to `apps/mobile/native/App.tsx`: lay the merged `tasks` out as
  horizontal Kanban columns via `buildKanban(tasks, { groupBy: 'status', columns: ['open',
  'in_progress', 'blocked', 'done'] })`, each column labelled with its card count (FR-013, FR-015).
- [x] T015 [US2] Add the `CaptureScreen` to `apps/mobile/native/App.tsx`: a title `TextInput` + Add
  button that blocks submission of an empty title and, on submit, creates a Task through the offline-
  first `SyncEngine.createTask({ title, status: 'open', due: new Date().toISOString() })` and clears the
  input; the new task appears immediately (pending) on My Day / Board via the merge until it syncs
  (FR-014, FR-008).

**Checkpoint**: The mobile app has three working screens rendering the optimistic merge with a pending
marker and a header sync badge; offline captures appear instantly and never blank-screen on an offline
read. The report caveat is closed (SC-004).

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Documentation and final verification across both stories.

- [x] T016 [P] Update `apps/mobile/README.md`: document `mergeTasks()`/`optimisticTasks()` in the gated
  `src/` core (OPTIMISTIC-DEDUP) and describe `native/App.tsx` as a multi-screen shell (My Day · Board ·
  Capture) wired to the gated core, restating why `native/` is excluded from `tsconfig`/`eslint`/`build`
  (no native toolchain in CI) and that the device build is plumbing, not new logic. (FR-018.)
- [x] T017 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the OPTIMISTIC-DEDUP invariant and the whole suite
  are green (commit message records: 54 tasks, 163 unit/integration, 108 invariants green; this feature
  adds 5 invariant assertions).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. T004 (`SyncEngine.pendingMutations()`) BLOCKS the
  mobile selector and the shell — both read optimistic state through it.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs `pendingMutations()` and the
  `QueuedMutation` shape). Pure-core; no UI.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational and on US1 — the shell renders `mergeTasks`
  and reads `pendingMutations()`. It is presentation only; it adds no gated logic.
- **Polish (Phase 5)**: Depends on both stories being complete.

### User Story Dependencies

- **US1 (P1)**: After Foundational. The optimistic core (selector + invariant) the shell renders. MVP.
- **US2 (P1)**: After US1. Thin RN presentation over US1's merge + the 029 core; excluded from the gate.

### Within Each User Story

- The named invariant test (T005) was written FIRST and failed before the selector existed.
- `optimisticTasks` before `mergeTasks` (the merge calls the extractor); the selector before its
  entrypoint export (T008); the export before the shell consumes it (US2).
- In US2, the engine/state wiring (T010) and `refresh()` (T011) before the screens (T013–T015); the tab
  shell (T012) frames them.

### Parallel Opportunities

- **Setup**: T002 and T003 read different files — run in parallel ([P]); T001 is the baseline check.
- **US1**: largely serial — `optimisticTasks` and `mergeTasks` live in the same file
  (`optimistic.ts`) and the invariant test exercises both; the entrypoint export (T008) follows.
- **US2**: the screens (T013/T014/T015) all edit the single `native/App.tsx`, so they were serialized
  against each other within that file rather than run in parallel.
- **Polish**: T016 (`README.md`) is independent of code ([P]); T017 is the final gate.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (`pendingMutations()`) → Phase 3 US1.
2. STOP and VALIDATE: an offline-created task renders instantly and shows exactly once on confirm
   (OPTIMISTIC-DEDUP green).
3. Ship — optimistic offline rendering exists in the gated core for any screen to consume.

### Incremental Delivery

1. Setup + Foundational → the queue is readable through the shared engine.
2. US1 → invariant green → ship (optimistic merge in the gated core: the MVP).
3. US2 → on-device smoke → ship (three-screen shell renders the merge; report caveat closed).

### Named Safety Invariant

**OPTIMISTIC-DEDUP** — an offline-created task renders instantly but shows EXACTLY ONCE once the server
confirms it (same client-minted id), with the server copy winning — proven by
`apps/mobile/src/selectors/optimistic.invariant.test.ts` (T005, 5 assertions). It is the RENDER half of
the queue's exactly-once OFFLINE-REPLAY WRITE guarantee. (Constitution Principles I, VI, X.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO new persistence/write path; the only
  `packages/api-client` change is the one-line `pendingMutations()` read accessor (T004).
- The optimistic merge/selector is 100% in the framework-agnostic, node-tested mobile core (no
  React/RN import); the `native/App.tsx` shell is thin presentation and is excluded from the static gate
  (Metro + Xcode/Android SDK absent in CI), documented in `apps/mobile/README.md`.
- "Server wins on conflict" is a whole-record win by id at the view layer, NOT a field-level CRDT merge
  (spec Assumptions); collaborative convergence is the CRDT layer's concern.
- Verify the invariant fails before implementing; keep the gate green; commit after each logical group.
