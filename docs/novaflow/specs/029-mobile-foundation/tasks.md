# Tasks: Mobile Foundation — Offline Sync Engine Core

**Feature Branch**: `029-mobile-foundation`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was performed and merged in commit
`9f269fc`; all checkboxes are marked complete because the feature is built, green, and on `main`.

**Input**: Design documents from `/specs/029-mobile-foundation/` ([plan.md](./plan.md), [spec.md](./spec.md))

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**OFFLINE-REPLAY** — a task created offline syncs to exactly one server effect after reconnect, across an app
restart and a dropped ack — shipped as this feature's own
`apps/mobile/src/sync/sync-engine.invariant.test.ts` (constitution Principle VI; frontend Art. 4). The My Day
PARTITION property is asserted as a partition invariant inside the selector's unit suite. All tests run in
node with the in-memory device store — no `TEST_DATABASE_URL` and no native toolchain required.

**Organization**: Tasks are grouped by user story so each can be implemented and tested independently. US1
(offline-first `SyncEngine`) and US2 (the `AsyncStorageKeyValueStore` it persists through) are co-P1: the
durable store is the place US1's "survives a restart" guarantee lives, so they were built together as the
foundation. US3 (`myDay` selector) is a pure read-model that layers on top. US4 (the deferred RN reference
shell) wires the gated core but ships no tested logic and is excluded from the gate.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (New Package Scaffold)

**Purpose**: Stand up the new `apps/mobile` workspace package with the gate-only-`src/` split, depending
only on the two shared packages it reuses. No new offline/replay/persistence engine, no backend change, no
migration.

- [x] T001 Confirm the reuse surfaces exist before building on them (no edits): `OfflineMutationQueue`
  (`enqueue`/`size`/`flush`) + `clientSender` + `FlushResult` (offline queue + idempotency-keyed replay),
  `NovaFlowClient.createNode`, `KeyValueStore` port, `MemoryKeyValueStore`, `NovaFlowClient`,
  `MemoryAuthProvider`, `Transport`/`HttpResponse`, `Properties`, `uuidGenerator`/`IdGenerator`,
  `CreateNodeInput`, `QueuedMutation` in `packages/api-client/src/`; `ViewNode` and `readDate` in
  `packages/view-blocks/src/`. (At this point api-client had no `SyncEngine` class — the mobile engine
  composes the queue directly.)
- [x] T002 Create `apps/mobile/package.json`: `@novaflow/mobile`, `private`, `type: module`, `version 0.0.0`;
  `dependencies` are exactly `@novaflow/api-client` and `@novaflow/view-blocks` (`workspace:*`) — no `react`,
  no `react-native`, no AsyncStorage module; `scripts` `typecheck`/`build` run `tsc --noEmit` and `lint` runs
  `eslint src`, so all three gate steps target `src` only. (FR-012, FR-014.)
- [x] T003 [P] Create `apps/mobile/tsconfig.json`: `extends ../../tsconfig.base.json` with `include: ["src"]`
  so the static gate compiles only the framework-agnostic core and never requires `react-native`. (FR-014,
  Principle X.)
- [x] T004 [P] Register the package in the workspace lockfile (`pnpm-lock.yaml` gains the `@novaflow/mobile`
  entry) so `pnpm` resolves the two workspace deps.

**Checkpoint**: `apps/mobile` exists, resolves its two workspace deps, and the gate is scoped to `src/`.

---

## Phase 2: User Story 2 - Persist offline state through a portable store (Priority: P1)

**Goal**: Provide the durable, injectable device store the offline queue writes through — an
`AsyncStorageKeyValueStore` implementing the shared `@novaflow/api-client` `KeyValueStore` port over an
injected `AsyncStorageLike`, plus an in-memory default — so US1's "survives a restart" guarantee has a place
to live and the whole core is exercisable in node with no native module.

**Independent Test**: Wrap a `MemoryAsyncStorage` in `AsyncStorageKeyValueStore`, round-trip
`get`/`set`/`delete`, and list keys with and without a prefix filter — asserting faithful delegation to the
device store.

**Reuses**: the `KeyValueStore` port from `packages/api-client/src/` UNCHANGED.

> Built first (with US1) because the SyncEngine is constructed with this store in every US1 scenario.

### Tests for User Story 2 (written first, fail before implementation) ⚠️

- [x] T005 [P] [US2] Add `apps/mobile/src/storage/async-storage.unit.test.ts`: `get` returns `null` before a
  `set`, `'1'` after `set('a','1')`, `null` again after `delete('a')` (round-trip fidelity, FR-008, US2-1);
  `keys()` returns all keys and `keys('mq:')` returns only the prefix-matching keys (prefix listing for the
  offline-queue namespace, FR-008, US2-2).

### Implementation for User Story 2

- [x] T006 [US2] Create `apps/mobile/src/storage/async-storage.ts`: define the `AsyncStorageLike` port
  (`getItem`/`setItem`/`removeItem`/`getAllKeys`) — the injected (not imported) subset of RN AsyncStorage the
  queue needs (FR-007); implement `AsyncStorageKeyValueStore implements KeyValueStore`, delegating `get` →
  `getItem`, `set` → `setItem`, `delete` → `removeItem`, and `keys(prefix?)` → `getAllKeys` filtered by
  prefix when supplied (FR-008); and implement `MemoryAsyncStorage` (a `Map`-backed `AsyncStorageLike`) as
  the test fixture and no-persistence default (FR-009, US2-3). No `react-native` import. (Principle X.)
- [x] T007 [US2] Run `apps/mobile/src/storage/async-storage.unit.test.ts` green under the Vitest `unit`
  project (no native module, no DB).

**Checkpoint**: All durable mobile state has an injectable home; the in-memory default makes the core
node-testable with no native dependency. US1 can now persist its queue.

---

## Phase 3: User Story 1 - Capture a task offline and have it sync exactly once (Priority: P1) 🎯 MVP

**Goal**: A task captured offline is saved on the device immediately and replayed to the server **exactly
once** on reconnect — never lost, never duplicated — even across an app kill+relaunch and a dropped first
acknowledgement. Delivered by a thin `SyncEngine` that composes the shared `OfflineMutationQueue` +
`clientSender` and adds a `createTask(properties)` convenience routing through the idempotency-keyed
`createNode` queue path.

**Independent Test**: Construct a `SyncEngine` over a `NovaFlowClient` whose transport dedups by
`idempotency-key` and drops the first ack, `createTask` while `online: false`, build a fresh engine over the
same store (restart), reconnect, flush twice, and assert the server recorded exactly one effect with the
queue drained to zero.

**Reuses**: the base `SyncEngine`, `OfflineMutationQueue`, `clientSender`, `createNode` path, `uuidGenerator`
from `packages/api-client/src/` UNCHANGED — no new offline/replay/persistence engine; and US2's
`AsyncStorageKeyValueStore` + `MemoryAsyncStorage` for the durable store.

### Tests for User Story 1 (written first, fail before implementation) ⚠️

- [x] T008 [P] [US1] **NAMED SAFETY INVARIANT — OFFLINE-REPLAY**: create
  `apps/mobile/src/sync/sync-engine.invariant.test.ts`. A stub `Transport` dedups by `idempotency-key` and
  optionally drops the first ack while counting committed `effects`. Assert: (a) `createTask` while
  `online: false` reports `synced: false`, `pending() === 1`, `effects === 0` (queued, not sent, FR-002,
  US1-1); (b) a fresh `SyncEngine` over the SAME `AsyncStorageKeyValueStore`/`MemoryAsyncStorage` still
  reports `pending() === 1` (restart durability, FR-004, US1-2); (c) `setOnline(true)` with the first ack
  dropped retains the mutation (`pending() === 1`, FR-005, US1-3); (d) a second `flush()` replays under the
  same `Idempotency-Key`, drains to `0`, and the server has `effects === 1` across the whole sequence
  (exactly-once, FR-003, FR-005, US1-4, SC-001). Plus: an `online: true` `createTask` reports `synced: true`,
  `pending() === 0`, `effects === 1` immediately (FR-006, US1-5, SC-003). (Constitution Principle VI;
  frontend Art. 4.)

### Implementation for User Story 1

- [x] T009 [US1] Create `apps/mobile/src/sync/sync-engine.ts`. Define `SyncEngineOptions`
  (`store?`/`idGenerator?`/`now?`/`online?`) and `CreateResult` (`{ id, synced }`). Construct (own) an
  `OfflineMutationQueue` over the injected `store` (default `MemoryKeyValueStore`), `clientSender(client)`,
  and the injected clock; mint ids via the injected `idGenerator` (default `uuidGenerator`). Implement
  `createTask(properties)`: mint a client-side `id`, enqueue `{ kind: 'createNode', input: { type: 'Task',
  id, properties } }` keyed by that id (the id is BOTH the node id and the `Idempotency-Key`, FR-001, FR-003),
  flush immediately when online (FR-006), and return `{ id, synced }`. Expose `pending()`, `flush()` (safe to
  repeat, idempotent per mutation), `isOnline()`, and `setOnline(online)` (coming online flushes). No
  duplicated queue/replay logic. (FR-001–FR-006, Principle X.)
- [x] T010 [US1] Run `apps/mobile/src/sync/sync-engine.invariant.test.ts` green under the Vitest `invariants`
  project (no native module, no DB) — exactly-once across restart + dropped ack proven.

**Checkpoint**: Offline-first capture works end-to-end in node — the OFFLINE-REPLAY trust anchor is proven.
This is the MVP the device shell renders against.

---

## Phase 4: User Story 3 - See today's tasks bucketed for a "My Day" screen (Priority: P2)

**Goal**: A pure `myDay(tasks, todayMs, dueField?)` selector that buckets task nodes into `overdue` /
`today` / `upcoming` / `noDate` against an injected "now" using UTC day boundaries, reading each task's due
date via `@novaflow/view-blocks`, and PARTITIONing the input (every task in exactly one section).

**Independent Test**: Pass a fixed set of task nodes (overdue, today, upcoming, undated, and an unparseable
date) with a fixed `todayMs` and assert each lands in the expected bucket and that the four buckets together
contain every input task exactly once.

**Reuses**: `ViewNode` and `readDate` from `packages/view-blocks/src/` UNCHANGED — the task-node shape and
due-date reading are not redefined here.

### Tests for User Story 3 (written first, fail before implementation) ⚠️

- [x] T011 [P] [US3] Add `apps/mobile/src/selectors/my-day.unit.test.ts`: tasks due before / on / after a
  fixed UTC "today" and one undated bucket into `overdue` / `today` / `upcoming` / `noDate` respectively
  (FR-010, US3-1); **PARTITION invariant** — for a set including a UTC-boundary task (`...T23:00:00Z`) and an
  unparseable-date task, the sum of the four bucket sizes equals the input count and the union of bucketed
  ids equals the input ids (every task in exactly one section; unparseable falls to `noDate`, FR-011, US3-2,
  SC-004).

### Implementation for User Story 3

- [x] T012 [US3] Create `apps/mobile/src/selectors/my-day.ts`: define `MyDaySections`
  (`overdue`/`today`/`upcoming`/`noDate` arrays of `ViewNode`); compute the UTC day window from the injected
  `todayMs` (`startOfUtcDay` + a `DAY_MS` span); in a single linear pass read each task's due via
  `readDate(task, dueField)` (default `'due'`) and place it — `undefined` (missing or unparseable) → `noDate`,
  `< start` → `overdue`, `< end` → `today`, else `upcoming` — so the result is a strict partition. (FR-010,
  FR-011, Principle X.)
- [x] T013 [US3] Run `apps/mobile/src/selectors/my-day.unit.test.ts` green under the Vitest `unit` project.

**Checkpoint**: The first read-model the device shell renders is deterministic and partition-safe.

---

## Phase 5: User Story 4 - Reference native shell wiring the tested core (Priority: P3)

**Goal**: A worked, documentation-as-code example of how the gated core drives a real React Native screen —
`native/App.tsx` — explicitly EXCLUDED from the gate so it requires no Metro/Xcode/Android SDK and ships no
tested logic.

**Independent Test**: Inspect `native/App.tsx` and confirm it constructs the engine from the core's public
exports, wires capture → `createTask` and render → `myDay`, and is excluded via `tsconfig.json`
`include: ["src"]`.

**Reuses**: the gated core's public barrel only (US1–US3) plus `@novaflow/api-client` and the real RN
AsyncStorage on device.

- [x] T014 [US4] Create `apps/mobile/src/index.ts` — the public barrel: re-export `myDay` / `MyDaySections`,
  `AsyncStorageKeyValueStore` / `AsyncStorageLike` / `MemoryAsyncStorage`, and `SyncEngine` / `CreateResult` /
  `SyncEngineOptions`, so the shell (and any consumer) imports a single core surface. (FR-013.)
- [x] T015 [US4] Create `apps/mobile/native/App.tsx` — the reference single-screen My Day shell: construct a
  `NovaFlowClient` (with the existing `MemoryAuthProvider` stand-in) + `SyncEngine` backed by the real RN
  `@react-native-async-storage/async-storage` via `AsyncStorageKeyValueStore`, show a pending-sync count via
  `pending()`, quick-add via `createTask`, and list today's tasks via `myDay`. Import only the core's public
  surface (`../src`) plus `@novaflow/api-client` — no duplicated logic. File-header comment documents that it
  is excluded from the gate. (FR-014, US4-2.)
- [x] T016 [US4] Confirm the exclusion holds: `apps/mobile/tsconfig.json` `include: ["src"]` and the
  `package.json` `lint`/`build` scripts target only `src`, so the static gate never compiles `react-native`
  and needs no native toolchain. (FR-014, US4-1, SC-005, SC-006.)

**Checkpoint**: The device build has a starting point that wires straight into the gated core, with the gate
unaffected.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Documentation and final whole-gate verification across the package.

- [x] T017 [P] Add `apps/mobile/README.md`: what is in the static gate (`src/` — `SyncEngine` /
  `AsyncStorageKeyValueStore` / `myDay`, with the OFFLINE-REPLAY and PARTITION notes) vs deferred (`native/`,
  excluded; device-run instructions to `pnpm add react react-native @react-native-async-storage/async-storage`
  and scaffold).
- [x] T018 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit`
  (`AsyncStorageKeyValueStore` round-trip/prefix + `myDay` bucketing & PARTITION) and `invariants`
  (OFFLINE-REPLAY + online-create-immediate) projects, confirming `apps/mobile` is green with no native
  toolchain present (4 unit + 2 invariant tests for this feature; full repo gate green: 54 tasks, 152
  unit/integration, 76 invariants). (SC-005, SC-006.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the new `apps/mobile` scaffold + gate scoping come first.
- **US2 (Phase 2, P1)**: Depends on Setup. Built first among the stories because the SyncEngine is
  constructed with this store in every US1 scenario; the `KeyValueStore` port it implements is reused
  unchanged.
- **US1 (Phase 3, P1, MVP)**: Depends on Setup and on US2's store for its durable queue. The exactly-once
  trust anchor.
- **US3 (Phase 4, P2)**: Depends on Setup only (needs `@novaflow/view-blocks`, not US1/US2). Independent of
  the sync/storage code.
- **US4 (Phase 5, P3)**: Depends on US1–US3 — it imports the public barrel (T014) that re-exports all three.
  Excluded from the gate.
- **Polish (Phase 6)**: After all stories.

### User Story Dependencies

- **US2 (P1)**: Standalone after Setup; reuses the api-client `KeyValueStore` port unchanged.
- **US1 (P1)**: After Setup; needs US2's store to persist its queue across the simulated restart. Reuses the
  api-client offline engine/queue/`createNode` path unchanged.
- **US3 (P2)**: After Setup; reuses `@novaflow/view-blocks` `ViewNode`/`readDate`. No dependency on US1/US2.
- **US4 (P3)**: After US1–US3; reference wiring over the barrel; ships no tested logic; outside the gate.

### Within Each User Story

- Tests were written FIRST and failed before implementation (T005 before T006; T008 before T009; T011 before
  T012).
- Port + adapter (US2) before the engine that persists through it (US1).
- Selector (US3) is self-contained.
- The barrel (T014) precedes the shell that imports it (T015).

### Parallel Opportunities

- **Setup**: T003 (`tsconfig.json`) and T004 (`pnpm-lock.yaml`) touch different files — run in parallel ([P]).
- **Cross-story after Setup**: US2 (`src/storage/`), US3 (`src/selectors/`), and US1's invariant test
  (`src/sync/`) each live in a different directory — their test files (T005, T008, T011) are independent and
  could be written in parallel ([P]). US1's implementation (T009) needs US2's store available.
- US3 is fully parallelizable with US1/US2 (different package subtree, no shared file).

---

## Implementation Strategy

### MVP First (US2 + US1)

1. Phase 1 Setup → Phase 2 US2 (durable store) → Phase 3 US1 (offline-first engine).
2. STOP and VALIDATE: a task captured offline syncs exactly once after reconnect, across a restart and a
   dropped ack (OFFLINE-REPLAY green).
3. The tested mobile core's trust anchor is in place.

### Incremental Delivery

1. Setup + US2 → durable injectable store, node-testable.
2. US1 → OFFLINE-REPLAY proven → MVP core.
3. US3 → deterministic My Day read-model (PARTITION).
4. US4 → reference RN shell over the barrel (excluded from the gate).

### Named Safety Invariant

**OFFLINE-REPLAY** — a task created offline syncs to exactly one server effect after reconnect, across an app
restart and a dropped ack — proven by this feature's own
`apps/mobile/src/sync/sync-engine.invariant.test.ts` (T008; constitution Principle VI, frontend Art. 4). The
**My Day PARTITION** property (every task in exactly one section) is asserted as a partition invariant in
`apps/mobile/src/selectors/my-day.unit.test.ts` (T011).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package (`apps/mobile`), NO migration, NO backend change, and NO new
  offline/replay/persistence engine — the queue, idempotency-keyed replay, `KeyValueStore` port, client, and
  the view-node/date logic are reused from `@novaflow/api-client` and `@novaflow/view-blocks` (Principle X).
- The mobile-specific additions are exactly: the `createTask` convenience, the `AsyncStorage` adapter, the
  `myDay` selector, the barrel, and the excluded reference shell.
- All tests run in node with the in-memory device store — no `TEST_DATABASE_URL`, no native toolchain.
- `native/App.tsx` is reference wiring, excluded from `tsconfig`/`lint`/`build`; the only files imported by
  the gate live under `src/`.
- As-built: built, green, and merged in `9f269fc`; every checkbox above is complete.
