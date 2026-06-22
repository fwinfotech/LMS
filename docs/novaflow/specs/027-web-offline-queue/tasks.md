# Tasks: Route Web Writes Through the Offline Queue

**Feature Branch**: `027-web-offline-queue`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature implemented and merged; every task below was performed.

**Input**: Design documents from `/specs/027-web-offline-queue/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **OFFLINE-REPLAY**
— a write created offline syncs to exactly one server effect after reconnect, across a page reload (fresh
runtime / same persisted store) and a dropped ack (constitution Principle VI Idempotency & exactly-once;
frontend Art. 4 offline-first; Principle X shared core / thin shells). It is proven at two levels: the shared
engine (`packages/api-client/src/sync-engine.invariant.test.ts`) and the web runtime
(`apps/web/src/lib/runtime.sync.invariant.test.ts`).

**Organization**: Tasks are grouped by user story so each can be implemented, tested, and shipped
independently. The shared `SyncEngine` (Phase 2) is the hard dependency for US1 (route web writes) and US2/US3
(indicator + reconnect). US1 is the MVP that closes the report caveat; US2 and US3 layer the connectivity UI
and automatic reconnect on top.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the workspace builds and the reuse surfaces exist before extending them. No new package,
no migration, no new dependency is introduced by this feature.

- [x] T001 Verify baseline gate is green before changes: run `pnpm turbo run typecheck lint build` and the
  Vitest `unit` + `integration` + `invariants` projects at repo root, confirming `packages/api-client`,
  `apps/web`, and `apps/mobile` are all currently passing (no edits yet).
- [x] T002 [P] Confirm api-client reuse surfaces exist and read their signatures (no edits): the
  `OfflineMutationQueue` + `clientSender` + `FlushResult` in `packages/api-client/src/offline-queue.ts` (dedup
  on `key` at enqueue line 66; replay under `idempotencyKey: m.key` line 153; `flushing` re-entrancy guard line
  52; `novaflow:mq:` prefix line 40), the `KeyValueStore` port + `MemoryKeyValueStore` in
  `packages/api-client/src/storage.ts`, `uuidGenerator`/`IdGenerator` in `packages/api-client/src/ids.ts`, and
  `NovaFlowClient.createNode`/`createEdge` (idempotency-key support) in `packages/api-client/src/client.ts`.
- [x] T003 [P] Confirm the prior-art mobile `SyncEngine` (029) in `apps/mobile/src/sync/sync-engine.ts` and
  the web write call site `useCreateNode` (024) in `apps/web/src/hooks/use-node.ts` (currently calls
  `client.createNode` directly), plus the web `Runtime`/`createRuntime` in `apps/web/src/lib/runtime.ts` and
  `runtime-context` — the surfaces this feature promotes / re-points.

---

## Phase 2: Foundational (Blocking Prerequisites) — the shared offline-first engine

**Purpose**: Promote the offline-write engine into the shared `@novaflow/api-client` package so web and mobile
build on ONE engine. Every user story below depends on this engine existing and being exported.

**⚠️ CRITICAL**: US1 cannot route web writes, and US2/US3 cannot subscribe/flush, until the shared `SyncEngine`
exists. This phase is shared foundation.

- [x] T004 [P] **NAMED SAFETY INVARIANT (engine level)** — "OFFLINE-REPLAY": add
  `packages/api-client/src/sync-engine.invariant.test.ts` with an idempotent fake transport/server (dedups by
  `idempotency-key`, can drop the first ack). Assert: create offline (`online: false`) → `synced === false`,
  `pending() === 1`, `server.effects === 0`; construct a fresh `SyncEngine` over the SAME `MemoryKeyValueStore`
  (restart) → `pending()` still 1; `setOnline(true)` with the first ack dropped → still 1; `flush()` again →
  drains to 0 with `server.effects === 1`. Plus a second test: `subscribe(listener)` is notified on a create,
  and an unsubscribed listener receives no further notifications. (FR-006, FR-007; SC-001; Principle VI.)
- [x] T005 [US-Foundation] Create `packages/api-client/src/sync-engine.ts`: the shared `SyncEngine` wrapping a
  new `OfflineMutationQueue(store ?? MemoryKeyValueStore, clientSender(client), now?)`. Mint a client-side id
  via `idGenerator ?? uuidGenerator` that is BOTH the resource id and the queue key (= Idempotency-Key). Expose
  `createNode(input)` and `createEdge(input)` (enqueue → `emit()` → if online `flush()` → return
  `{ id|key, synced: online && pending===0 }`), `flush()` (queue flush → `emit()`), `setOnline(online)` (set +
  `emit()` + if online `flush()`), `pending()` (= `queue.size()`), `isOnline()`, and `subscribe(listener)`
  returning an unsubscribe fn (backed by a `Set<() => void>` + private `emit()`). Define `SyncEngineOptions`
  (`store?`, `idGenerator?`, `now?`, `online?`) and `CreateResult` (`{ id, synced }`). (FR-001, FR-002, FR-003,
  FR-004, FR-006, FR-007, FR-014; Principles VI, X.)
- [x] T006 [US-Foundation] Export the engine from `packages/api-client/src/index.ts`:
  `export { type CreateResult, SyncEngine, type SyncEngineOptions } from './sync-engine';`. (FR-001.)
- [x] T007 [US-Foundation] Reduce mobile's `SyncEngine` in `apps/mobile/src/sync/sync-engine.ts` to a thin
  subclass of the shared `BaseSyncEngine` from `@novaflow/api-client`, keeping ONLY the `createTask(properties)`
  convenience method (`return this.createNode({ type: 'Task', properties })`) and re-exporting
  `CreateResult`/`SyncEngineOptions` — no behavior change. (FR-013; SC-003; Principle X.)
- [x] T008 [US-Foundation] Run the api-client invariant suite (T004) green AND re-run the full mobile suite to
  prove the promotion introduced zero behavior regression in mobile. (SC-003.)

**Checkpoint**: One shared offline-first `SyncEngine` exists in `@novaflow/api-client`, exported, with
OFFLINE-REPLAY proven; mobile is a thin subclass with its suite still green. User stories can begin.

---

## Phase 3: User Story 1 - A node created offline reaches the server exactly once on reconnect (Priority: P1) 🎯 MVP

**Goal**: Route the web node-create write through the shared `SyncEngine` (backed by localStorage), so an
offline create is accepted optimistically, persisted, and replays to EXACTLY ONE server effect on reconnect —
across a page reload and a dropped ack. This closes the report caveat "web does not yet route writes through
the offline queue."

**Independent Test**: Build a web runtime over a fake transport with `online: false`, create a node, confirm it
is queued (`pending() === 1`) with zero server effects; build a fresh runtime over the SAME persisted store
(page-reload simulation) and confirm the pending write survives; reconnect (`setOnline(true)`) with the first
ack dropped, flush again, and confirm the queue drains to zero with the server seeing EXACTLY ONE effect.

**Reuses**: the shared `SyncEngine` (Phase 2) and `packages/api-client`'s `OfflineMutationQueue` /
idempotency-keyed replay UNCHANGED.

### Tests for User Story 1

- [x] T009 [P] [US1] **NAMED SAFETY INVARIANT (web runtime level)** — "OFFLINE-REPLAY (web runtime)": add
  `apps/web/src/lib/runtime.sync.invariant.test.ts` with the idempotent fake server (drop-first-ack). Build
  `createRuntime({ transport, store: MemoryKeyValueStore, online: false })`, `engine.createNode({ type:'Task',
  ... })` → `synced === false`, `pending() === 1`, `server.effects === 0`; build a SECOND runtime over the SAME
  store (reload) → `pending()` still 1; `setOnline(true)` (ack dropped) → still 1; `flush()` → drains to 0,
  `server.effects === 1`. (FR-005, FR-006; SC-001, SC-002.)
- [x] T010 [P] [US1] Add `apps/web/src/lib/local-storage.unit.test.ts`: over a minimal in-memory Web Storage
  stand-in, the `LocalStorageKeyValueStore` round-trips `get`/`set`/`delete` and lists keys by prefix
  (`keys('novaflow:mq:')` returns only the prefixed keys; `keys()` returns all). (FR-012.)

### Implementation for User Story 1

- [x] T011 [US1] Create `apps/web/src/lib/local-storage.ts`: a `StorageLike` interface (the Web Storage subset
  the queue needs — `getItem`/`setItem`/`removeItem`/`length`/`key`), a `LocalStorageKeyValueStore` implementing
  the api-client `KeyValueStore` port over it (`get`/`set`/`delete`/`keys(prefix?)`), and `browserLocalStorage()`
  returning `globalThis.localStorage` or `null` when absent (SSR / node test env). (FR-012; Principle X port +
  adapter.)
- [x] T012 [US1] Wire the engine into the web runtime in `apps/web/src/lib/runtime.ts`: extend `RuntimeConfig`
  with `store?` and `online?` (test injection); add the `engine: SyncEngine` field to `Runtime`; add
  `defaultStore()` (= `LocalStorageKeyValueStore(browserLocalStorage())` else `MemoryKeyValueStore`) and
  `defaultOnline()` (= `navigator.onLine ?? true`); construct `new SyncEngine(client, { store: config.store ??
  defaultStore(), online: config.online ?? defaultOnline() })` and return it on the runtime. (FR-005, FR-010,
  FR-012.)
- [x] T013 [US1] Re-point `useCreateNode` in `apps/web/src/hooks/use-node.ts` from `client.createNode` to the
  engine: `mutationFn: (input) => engine.createNode(input)` (engine resolved via `useSyncEngine`, T015), keeping
  the existing `onSuccess` query invalidation so the node list refetches once a create lands. (FR-002, FR-003,
  FR-004.)
- [x] T014 [US1] Run the US1 tests (T009, T010) green and confirm the baseline gate
  (`pnpm turbo run typecheck lint build` + Vitest unit/invariants) stays green.

**Checkpoint**: Web node creates route through the offline-first engine; an offline create is durable and
replays exactly-once on reconnect (the MVP). The report caveat is closed.

---

## Phase 4: User Story 2 - See connectivity and pending-write status (Priority: P2)

**Goal**: A header pill that reads the engine's live online state and pending-write count and shows Offline /
Syncing N / Synced, subscribed to the engine so it updates as writes queue and drain — making the offline-first
guarantee visible.

**Independent Test**: Render `SyncIndicator` against a runtime whose engine reports a given online state and
pending count; confirm it shows "Offline" when offline, "Syncing N" when online with N pending, and "Synced"
when online with an empty queue, with an accessible `role="status"` label.

**Reuses**: the engine's `subscribe`/`isOnline`/`pending` surface (Phase 2) and the web `theme`.

### Implementation for User Story 2

- [x] T015 [US2] Create `apps/web/src/hooks/use-sync.ts` with `useSyncEngine()` (= `useRuntime().engine`) and
  `useSyncStatus(): { online, pending }`: seed from `engine.isOnline()`, then `engine.subscribe(update)` where
  `update` reads `isOnline()` + `await pending()` and `setState`; clean up via the returned unsubscribe and an
  `active` guard on unmount (no leaked updates after unmount). (FR-007, FR-009.)
- [x] T016 [US2] Create `apps/web/src/components/sync-indicator.tsx`: read `useSyncStatus()`; render a
  `<span role="status" aria-label={`sync: ${label}`}>` with a colored dot + label — "Offline"
  (`theme.danger`) when offline, `Syncing ${pending}` (amber) when online with pending writes, "Synced" (green)
  when online and empty. (FR-008, FR-009; SC-004.)
- [x] T017 [US2] Mount `<SyncIndicator />` in the header of `apps/web/src/components/app-shell.tsx` (alongside
  the workspace switcher / role / sign-out controls). (FR-008; SC-004.)

**Checkpoint**: A member can see at a glance whether they are offline, syncing N writes, or fully synced, and
the indicator updates automatically as the queue drains (no manual refresh).

---

## Phase 5: User Story 3 - Reconnect automatically flushes the queue (Priority: P2)

**Goal**: Wire the browser's native `online`/`offline` window events to the engine so going offline marks it
offline and coming back online marks it online and flushes the queue — making US1 automatic in a real browser.
Initial connectivity is read from `navigator.onLine` when the runtime is built (T012).

**Independent Test**: Mount the wiring hook; fire a window `offline` event and confirm subsequent writes queue;
fire `online` and confirm the engine is set online and the queue flushes; confirm listeners are removed on
unmount.

**Reuses**: `engine.setOnline` (Phase 2, flushes on coming online) and the `navigator.onLine` default (T012).

### Implementation for User Story 3

- [x] T018 [US3] Add `useOnlineDetection(): void` to `apps/web/src/hooks/use-sync.ts`: in a `useEffect`,
  `window.addEventListener('online', () => engine.setOnline(true))` and `('offline', () =>
  engine.setOnline(false))`, returning a cleanup that removes both listeners on unmount. (FR-011.)
- [x] T019 [US3] Call `useOnlineDetection()` from `apps/web/src/components/app-shell.tsx` so the app wires
  browser connectivity to the engine for the app lifetime; confirm `defaultOnline()` (T012) seeds the engine
  from `navigator.onLine` at construction. (FR-010, FR-011; SC-005.)

**Checkpoint**: On regaining connectivity in a real browser, queued web writes replay automatically via the
wired `online` event — no user action required.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and consistency across the three stories and the shared engine.

- [x] T020 [P] Verify the no-browser-host / no-localStorage paths do not crash: `browserLocalStorage()` returns
  `null` → runtime falls back to `MemoryKeyValueStore`; `defaultOnline()` returns `true` when `navigator` is
  unavailable (SSR / node test env). (Spec Edge Cases; FR-010, FR-012.)
- [x] T021 [P] Confirm subscriber/listener lifecycle is clean: `useSyncStatus` unsubscribes and guards against
  post-unmount `setState`; `useOnlineDetection` removes both window listeners on unmount (no leaks). (FR-009,
  FR-011.)
- [x] T022 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the new web/api-client tests are green and the mobile suite
  is still green after the engine promotion. (Reported gate: 54 tasks, 153 unit/integration, 81 invariants.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. The shared `SyncEngine` (T005) + its export (T006) BLOCK every
  user story; T004 (the engine invariant) is written alongside; T007 (mobile subclass) + T008 (mobile suite)
  prove the promotion is regression-free.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (needs the exported `SyncEngine`). T013
  (`useCreateNode` re-point) also depends on `useSyncEngine` from T015 (US2 hook file), so US1 + the US2 hook
  file land together in practice.
- **User Story 2 (Phase 4, P2)**: Depends on Foundational; the hook file (`use-sync.ts`, T015) is shared with
  US1's re-point and US3's wiring.
- **User Story 3 (Phase 5, P2)**: Depends on Foundational and the `use-sync.ts` hook file (T015/T018) and the
  `defaultOnline()` seeding from T012 (US1 runtime wiring).
- **Polish (Phase 6)**: Depends on all stories being complete.

### User Story Dependencies

- **US1 (P1)**: The MVP. Standalone after Foundational, modulo sharing the `use-sync.ts` hook file with US2.
- **US2 (P2)**: After Foundational. Adds the indicator over the engine's existing subscribe/pending surface.
- **US3 (P2)**: After Foundational. Wires browser events to `engine.setOnline`; makes US1 automatic.

### Within Each / Across Stories

- The engine (T005) and its export (T006) precede everything; the engine invariant (T004) is the trust spine.
- `apps/web/src/hooks/use-sync.ts` is shared by US1 (`useSyncEngine`), US2 (`useSyncStatus`), and US3
  (`useOnlineDetection`) — serialize edits to that single file.
- `apps/web/src/components/app-shell.tsx` is edited by US2 (mount `<SyncIndicator/>`, T017) and US3
  (`useOnlineDetection()`, T019) — serialize those two edits.
- The web runtime wiring (T012) precedes the `useCreateNode` re-point (T013) and seeds US3's initial online
  state.

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel ([P]).
- **Foundational**: the engine invariant test (T004) can be drafted in parallel with the engine (T005), then
  run against it.
- **US1 tests**: T009 (`runtime.sync.invariant.test.ts`) and T010 (`local-storage.unit.test.ts`) touch
  different files — run in parallel ([P]).
- **Polish**: T020 and T021 are independent verifications — run in parallel ([P]).

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (shared engine) → Phase 3 US1.
2. STOP and VALIDATE: an offline web create is durable and replays to exactly one server effect on reconnect,
   across a reload and a dropped ack (OFFLINE-REPLAY at the web-runtime level).
3. Ship — the report caveat "web does not yet route writes through the offline queue" is closed.

### Incremental Delivery

1. Setup + Foundational → one shared engine, exported, mobile still green.
2. US1 → test independently → ship (web writes offline-safe, exactly-once).
3. US2 → test independently → ship (queue state visible in the header).
4. US3 → test independently → ship (reconnect flushes automatically in the browser).

### Named Safety Invariant

**OFFLINE-REPLAY** — a write created offline syncs to exactly one server effect after reconnect, across a
page reload (fresh runtime / same persisted store) and a dropped ack — proven at TWO levels: the shared engine
(T004, `packages/api-client/src/sync-engine.invariant.test.ts`) and the web runtime (T009,
`apps/web/src/lib/runtime.sync.invariant.test.ts`). (Constitution Principle VI; frontend Art. 4; Principle X.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, and NO new queue persistence logic — it builds the shared
  `SyncEngine` over the existing `OfflineMutationQueue` and adds a web `localStorage` `KeyValueStore` adapter.
- The engine promotion is a net simplification: mobile's `SyncEngine` drops from ~78 lines to ~14 (a thin
  `createTask` subclass) with zero behavior change.
- This slice routes the web **node create** write path; the engine also supports `createEdge` for parity.
  Update/delete and CRDT op replay paths are out of scope.
- As-built: every task above was performed and merged; checkboxes reflect completed work. Keep the gate green;
  commit after each task or logical group.
