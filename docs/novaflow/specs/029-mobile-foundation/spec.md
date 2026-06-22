# Feature Specification: Mobile Foundation — Offline Sync Engine Core

**Feature Branch**: `029-mobile-foundation`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "apps/mobile — the bare React Native app core: an offline-first sync engine, an AsyncStorage-backed key-value store, and a My Day task selector, all reusing the shared `@novaflow/api-client` and `@novaflow/view-blocks` packages. The framework-agnostic core is node-tested and gated; the native RN device/Metro shell is a reference, deferred behind the gate. Frontend constitution Art. 4 (offline-first / OFFLINE-REPLAY)."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native and the shared client logic (api-client, view-blocks) is reused by web AND
  mobile per Principle X. This feature establishes the MOBILE half of that contract: a tested, plain-TS
  mobile core that an RN device shell can wire up later. The headline trust property is offline-first:
  a task captured with no connectivity must reach the server exactly once when the device reconnects —
  even across an app restart and a dropped acknowledgement. The native screen exists as reference
  wiring but is deliberately excluded from the static gate (no native toolchain in CI), so every story
  below is provable in the node test environment.
-->

### User Story 1 - Capture a task offline and have it sync exactly once (Priority: P1)

A person using NovaFlow on a phone captures a task while offline (no signal, airplane mode, a dead
spot). The task must be saved on the device immediately and, once connectivity returns, replayed to the
server **exactly once** — never lost, never duplicated — even if the app was killed and relaunched in
between, or the network dropped the server's acknowledgement on the first attempt. The mobile
`SyncEngine` provides this by minting a client-side id that doubles as both the node id and the
`Idempotency-Key`, persisting the queued write through a durable device store so it survives a restart,
and replaying it on reconnect under that same key so the server dedups any retry.

**Why this priority**: This is the trust anchor of a mobile task app and the explicit subject of the
feature's named safety invariant (OFFLINE-REPLAY). An offline-first client that loses a write, or
double-applies one after a flaky reconnect, is not usable. It is the smallest slice that delivers the
core mobile value and the hard dependency of every screen the device shell renders.

**Independent Test**: Construct a `SyncEngine` over a `NovaFlowClient` whose transport dedups by
`idempotency-key` and drops the first acknowledgement, create a task while `online: false`, restart
(build a fresh engine over the same device store), reconnect, flush twice, and assert the server
recorded exactly one effect with the queue drained to zero.

**Acceptance Scenarios**:

1. **Given** a `SyncEngine` constructed with `online: false`, **When** the member calls
   `createTask({ title: 'buy milk' })`, **Then** the result reports `synced: false`, the queue has
   exactly one pending mutation, and the server has recorded zero effects (the write is queued, not
   sent).
2. **Given** a queued offline task and a fresh `SyncEngine` constructed over the **same** device store
   (simulating an app restart), **When** `pending()` is read on the new engine, **Then** it still
   reports one pending mutation — the queued write survived the restart because it lives in the store.
3. **Given** that restarted engine reconnecting via `setOnline(true)` where the server commits the
   write but its acknowledgement is dropped, **When** the first flush completes, **Then** the mutation
   is retained (still one pending) because the client never saw the ack.
4. **Given** the retained mutation and a second `flush()`, **When** the engine replays the write under
   the same `Idempotency-Key` (== the client-minted id), **Then** the server recognises the replay,
   responds idempotently, the queue drains to zero, and the server has recorded **exactly one** effect
   across the whole sequence (restart + two flushes + dropped ack).
5. **Given** a `SyncEngine` constructed with `online: true`, **When** the member calls `createTask`,
   **Then** the result reports `synced: true`, the queue is empty, and the server has recorded exactly
   one effect immediately (online creates flush at once).

---

### User Story 2 - Persist offline state on the device through a portable store (Priority: P1)

The offline queue's durability depends on a place to write that survives an app restart. React Native
has no `localStorage` and no `AsyncStorage` by default in the test environment, so the mobile core must
not import the native module directly. This feature provides `AsyncStorageKeyValueStore`, an adapter
that implements the shared `@novaflow/api-client` `KeyValueStore` port over an injected,
AsyncStorage-shaped device store, plus an in-memory default (`MemoryAsyncStorage`) used for tests and
as a no-persistence fallback. On a real device the RN `@react-native-async-storage/async-storage`
module is injected; in node, the in-memory store stands in — same code path, no native dependency in
the gate.

**Why this priority**: Without a durable, injectable store, Story 1's "survives a restart" guarantee
has nowhere to live and the core cannot be tested in node. It is a co-P1 foundation: the SyncEngine is
constructed with this store in every scenario above.

**Independent Test**: Wrap a `MemoryAsyncStorage` in `AsyncStorageKeyValueStore` and exercise the
`KeyValueStore` contract directly — round-trip `get`/`set`/`delete`, and list keys with and without a
prefix filter — asserting the adapter faithfully delegates to the device store.

**Acceptance Scenarios**:

1. **Given** an `AsyncStorageKeyValueStore` over an empty device store, **When** a key is read before
   it is set, **Then** `get` returns `null`; after `set('a', '1')`, `get('a')` returns `'1'`; after
   `delete('a')`, `get('a')` returns `null` again (round-trip fidelity).
2. **Given** keys `mq:1`, `mq:2`, and `other` set in the store, **When** `keys()` is called with no
   argument, **Then** all three keys are returned; **When** `keys('mq:')` is called with a prefix,
   **Then** only `mq:1` and `mq:2` are returned (prefix filtering for the offline queue's namespace).
3. **Given** no native `AsyncStorage` is available (the node gate, or an RN setup that has not injected
   one), **When** the core runs, **Then** it uses `MemoryAsyncStorage` and never imports the native
   module — the durable-state dependency stays behind the injected port.

---

### User Story 3 - See today's tasks bucketed for a "My Day" screen (Priority: P2)

A person opening the mobile app wants their tasks organised for the day: what is overdue, what is due
today, what is coming up, and what has no date. The mobile core provides `myDay()`, a pure selector
that buckets a list of task nodes into `overdue` / `today` / `upcoming` / `noDate` relative to an
injected "now" (so it is deterministic and testable), reading each task's due date through
`@novaflow/view-blocks`. The buckets PARTITION the input: every task lands in exactly one section.

**Why this priority**: It is the first read-model the device shell renders and the visible payoff of
the capture flow, but it depends on no connectivity and no persistence — it is pure presentation logic
over whatever tasks the client holds. P2 because Stories 1 and 2 establish the offline-first foundation
the screen sits on; on its own it still delivers a usable, deterministic day view.

**Independent Test**: Pass a fixed set of task nodes (overdue, today, upcoming, undated, and an
unparseable date) with a fixed `todayMs` and assert each lands in the expected bucket and that the four
buckets together contain every input task exactly once (PARTITION).

**Acceptance Scenarios**:

1. **Given** tasks due before today, on today, after today, and with no due date, **When** `myDay` is
   called with a fixed "now", **Then** they are bucketed into `overdue`, `today`, `upcoming`, and
   `noDate` respectively, by UTC day boundaries.
2. **Given** any set of tasks — including one whose due value is not a parseable date — **When**
   `myDay` is called, **Then** the total count across all four buckets equals the input count and the
   union of bucket ids equals the input ids (PARTITION: exactly one section per task; an unparseable
   date falls to `noDate`).

---

### User Story 4 - Reference native shell wiring the tested core (Priority: P3)

A mobile developer picking up the device build needs a worked example of how the tested core is wired
into a real React Native screen. This feature ships `native/App.tsx`: a single-screen "My Day" shell
that constructs a `NovaFlowClient` + `SyncEngine` (backed by the real RN `AsyncStorage`), shows a
pending-sync count, lets the user quick-add a task, and lists today's tasks via `myDay`. Because it
imports `react-native` — which needs the Metro bundler and Xcode/Android SDK to build, and the CI gate
has no native toolchain — `native/` is **excluded** from `tsconfig`, `eslint`, and `build`. It is
reference wiring, not gated code.

**Why this priority**: It is documentation-as-code: it proves the core is shaped to drive a screen and
gives the device build a starting point, but it ships no tested logic and is intentionally outside the
gate. Lowest priority because RN/Expo device packaging is a deferred follow-up on the roadmap.

**Independent Test**: Inspect `native/App.tsx` and confirm it constructs the engine from the core's
public exports, wires capture → `createTask` and render → `myDay`, and is excluded from the gate via
`tsconfig.json` `include: ["src"]` (so the static gate never compiles `react-native`).

**Acceptance Scenarios**:

1. **Given** the static gate (`typecheck` / `lint` / `build`), **When** it runs, **Then** `native/` is
   not compiled — `tsconfig.json` includes only `src`, so `react-native` is never required and the gate
   needs no native toolchain.
2. **Given** the reference shell, **When** a developer reads it, **Then** it imports only the core's
   public surface (`AsyncStorageKeyValueStore`, `SyncEngine`, `myDay`, `MyDaySections`) plus
   `@novaflow/api-client` and `@novaflow/view-blocks`, demonstrating capture and My Day over the gated
   core with no duplicated logic.

---

### Edge Cases

- **App killed mid-queue**: a task queued offline and then a hard restart (a brand-new engine over the
  same store) must still show as pending and must replay on reconnect — the queue is durable, not
  in-memory (US1-2).
- **Dropped acknowledgement after a server commit**: the server applied the write but the client never
  received the ack. The retained mutation replays under the same key and the server dedups, yielding
  exactly one effect, not two (US1-3, US1-4).
- **Unparseable due date**: a task whose due value is not a valid date is not silently dropped or
  double-counted — it lands in `noDate`, preserving the PARTITION (US3-2).
- **UTC day boundary**: a task due at `2026-06-18T23:00:00Z` is "today" when today is `2026-06-18` —
  bucketing is by UTC day start/end, deterministic against the injected `todayMs`.
- **No native AsyncStorage**: the core never assumes a native module is present; absent an injected
  device store, the in-memory default is used and nothing imports `react-native` (US2-3).
- **Repeated flush**: flushing an already-drained queue is safe and a no-op; flushing is idempotent per
  mutation (US1-4 relies on a second flush being safe).
- **Online create**: with `online: true`, a create flushes immediately and reports `synced: true`; no
  manual flush is required (US1-5).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The mobile core MUST provide a `SyncEngine` that composes the shared
  `@novaflow/api-client` offline-first primitives — an `OfflineMutationQueue` over a `KeyValueStore`,
  driven by `clientSender(client)` — and exposes a `createTask(properties)` convenience that enqueues a
  `Task` node create routed through the shared `createNode` path (no duplicated queue/replay logic).
- **FR-002**: A task created while the engine is offline MUST be queued (not sent), MUST report
  `synced: false`, and MUST appear in the pending count, with zero server effect until reconnect.
- **FR-003**: The client-minted id of a queued write MUST serve as BOTH the node id and the
  `Idempotency-Key`, so a replayed write produces exactly one server effect (OFFLINE-REPLAY).
- **FR-004**: A queued offline write MUST survive an app restart — a fresh `SyncEngine` constructed over
  the same device store MUST still report the write as pending (durable state lives in the store, not in
  memory).
- **FR-005**: On reconnect, queued writes MUST replay; if the first attempt's acknowledgement is dropped
  after the server committed, the mutation MUST be retained and replayed under the same key so the
  server dedups it — the total server effect across the restart, both flushes, and the dropped ack MUST
  be exactly one.
- **FR-006**: An online create (`online: true`) MUST flush immediately, report `synced: true`, and leave
  the queue empty, producing exactly one server effect at once.
- **FR-007**: The core MUST provide `AsyncStorageKeyValueStore`, implementing the shared
  `@novaflow/api-client` `KeyValueStore` port over an injected `AsyncStorageLike` device store, so all
  durable mobile state goes through this port rather than a directly imported native module.
- **FR-008**: `AsyncStorageKeyValueStore` MUST faithfully delegate `get` → `getItem`, `set` → `setItem`,
  `delete` → `removeItem`, and `keys(prefix?)` → `getAllKeys` (filtered by prefix when supplied) of the
  injected store.
- **FR-009**: The core MUST provide `MemoryAsyncStorage`, an in-memory `AsyncStorageLike` used as the
  test fixture and a no-persistence default, so the engine and adapter are fully exercisable in node
  with no native dependency.
- **FR-010**: The core MUST provide a `myDay(tasks, todayMs, dueField?)` selector that buckets task
  nodes into `overdue` / `today` / `upcoming` / `noDate` relative to an injected "now", using UTC day
  boundaries and reading the due date via `@novaflow/view-blocks`.
- **FR-011**: `myDay` MUST PARTITION its input — every task lands in exactly one of the four sections;
  a task with no due date, or an unparseable due value, lands in `noDate`; the bucket totals MUST sum to
  the input count.
- **FR-012**: The mobile core MUST be framework-agnostic plain TypeScript that runs in the node test
  environment and passes the static gate; it MUST reuse `@novaflow/api-client` (sync engine, KeyValueStore
  port, client) and `@novaflow/view-blocks` (view-node / date reading) rather than duplicating that logic.
- **FR-013**: The core's public surface MUST be exported from a single barrel (`src/index.ts`):
  `myDay` / `MyDaySections`, `AsyncStorageKeyValueStore` / `AsyncStorageLike` / `MemoryAsyncStorage`, and
  `SyncEngine` / `CreateResult` / `SyncEngineOptions`.
- **FR-014**: The reference React Native shell (`native/App.tsx`) MUST be EXCLUDED from the static gate
  (`tsconfig` includes only `src`; lint and build target only `src`), so the gate requires no Metro
  bundler and no native toolchain, while the shell still wires straight to the gated core.

### Key Entities *(include if feature involves data)*

- **Task node**: a graph node of `type: 'Task'` carrying `properties` (e.g. `title`, `status`, `due`).
  Created on the device via `SyncEngine.createTask`; bucketed for display by `myDay`. Its client-minted
  id is also its `Idempotency-Key`.
- **Queued mutation**: a pending offline write held in the durable device store until flushed. Keyed by
  the client-minted id; replayed on reconnect to exactly one server effect. (Owned by the shared
  `@novaflow/api-client` offline queue; this feature persists it through the AsyncStorage adapter.)
- **My Day sections**: a derived (not stored) view-model — `overdue`, `today`, `upcoming`, `noDate`
  arrays of task nodes — computed by `myDay` from a task list and an injected "now". A strict partition
  of the input.
- **Device store (`AsyncStorageLike`)**: the injected port the durable state lives behind —
  `getItem` / `setItem` / `removeItem` / `getAllKeys`. Backed on a real device by RN AsyncStorage; in
  tests and as a default by `MemoryAsyncStorage`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A task captured offline reaches the server **exactly once** after reconnect in 100% of
  replay sequences — including across an app restart and a dropped first acknowledgement (zero loss,
  zero duplication), proven by the OFFLINE-REPLAY invariant.
- **SC-002**: 100% of queued offline writes survive an app restart (a fresh engine over the same store
  still reports them pending); 0% are lost to in-memory-only state.
- **SC-003**: An online create produces exactly one server effect immediately, with the queue drained
  to zero, in 100% of cases.
- **SC-004**: `myDay` is a strict partition: for any task list, the sum of the four bucket sizes equals
  the input size and the union of bucketed ids equals the input ids — 100% of tasks land in exactly one
  section, including undated and unparseable-date tasks.
- **SC-005**: The mobile core (`src/`) passes the full static gate (`typecheck` / `lint` / `build`) and
  the Vitest `unit` + `invariants` projects with no native toolchain present; the native shell is
  excluded and never blocks the gate.
- **SC-006**: 100% of the mobile core's durable state flows through the injected `AsyncStorageLike` port;
  the gated core imports no native module (`react-native` / `@react-native-async-storage/async-storage`
  appear only in the excluded `native/` shell).

## Assumptions

- This feature delivers the **tested mobile core**, not a shippable device app. RN/Expo device + Metro
  packaging is a deliberate, roadmap-tracked follow-up; the native shell is reference wiring excluded
  from the gate because CI has no native toolchain.
- The offline queue, idempotency-keyed replay, KeyValueStore port, and client live in
  `@novaflow/api-client` and are **reused unchanged**; this feature adds the mobile-specific `createTask`
  convenience, the AsyncStorage adapter, and the My Day selector — no new offline/replay/persistence
  engine is built here.
- The view-node shape and due-date reading come from `@novaflow/view-blocks` (shared with web); this
  feature does not redefine the task model.
- "Now" is injected into `myDay` (and the engine's clock into the test) for determinism; the production
  shell passes `Date.now()`.
- The dev-header principal stand-in (`MemoryAuthProvider`) is used by the reference shell; real
  device auth is out of scope for this foundation.
- Multi-screen mobile (Board / Capture), optimistic offline rendering (merge of server + queued
  creates), and the move of `myDay` into shared `@novaflow/view-blocks` are **out of scope here** — they
  are a separate, later mobile-expansion epic.
- Safety invariant guarding this feature: **OFFLINE-REPLAY** — a task created offline syncs to exactly
  one server effect after reconnect, across an app restart and a dropped ack — proven by a named
  invariant test (constitution Principle VI; frontend Art. 4). The My Day PARTITION property is also
  asserted as a partition invariant in the selector's unit suite.
