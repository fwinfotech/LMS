# Feature Specification: Route Web Writes Through the Offline Queue

**Feature Branch**: `027-web-offline-queue`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Route web writes through the api-client offline queue (exactly-once replay
on reconnect). Closes the report caveat 'web does not yet route writes through the offline queue.' Promote
the mobile SyncEngine into the shared `@novaflow/api-client` so web and mobile share one offline-first write
engine; back it with localStorage on web; surface a connectivity/queue indicator; flush on reconnect."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is offline-first (frontend constitution Art. 4): a write made while disconnected must be
  durable and must replay to EXACTLY ONE server effect on reconnect, surviving an app restart and a
  dropped ack. The api-client already shipped the OfflineMutationQueue (021) and mobile already routed
  its writes through a local SyncEngine (029). The web SPA (023/024), however, called `client.createNode`
  directly — a write made offline simply failed. This feature closes that gap by promoting the engine
  into the shared package and routing web writes through it, so the same exactly-once guarantee mobile
  has now holds on web — without duplicating the engine per platform.
-->

### User Story 1 - A node created offline reaches the server exactly once on reconnect (Priority: P1)

A workspace member is using the NovaFlow web app and loses connectivity (flaky wifi, a tunnel, a laptop
going to sleep). They create a node anyway. Today (before this feature) the web app calls the API client
directly, so the create fails outright when offline — the work is lost. This story routes the web create
through the shared offline-first `SyncEngine`: the write is given a client-minted id, persisted to
localStorage, and the member keeps working. When connectivity returns the queued write replays to exactly
one server effect — even if the member reloaded the page in the meantime, and even if the first replay's
ack was dropped after the server already applied it.

**Why this priority**: This is the feature. It closes the explicit report caveat "web does not yet route
writes through the offline queue" and brings the web SPA into compliance with frontend constitution Art. 4
(offline-first) and the constitution's Idempotency & exactly-once principle. Without it, offline web writes
are silently lost; with it, the durability/exactly-once guarantee that mobile already had now covers web.

**Independent Test**: Build a web runtime over a fake transport with `online: false`, create a node
(`engine.createNode`), confirm it is queued (`pending() === 1`) and produced zero server effects; construct
a fresh runtime over the SAME persisted store (page-reload simulation) and confirm the pending write
survives; reconnect (`setOnline(true)`) with the first ack dropped, then flush again, and confirm the queue
drains to zero with the server seeing EXACTLY ONE effect.

**Acceptance Scenarios**:

1. **Given** the web app is offline, **When** the member creates a node, **Then** the create is accepted
   optimistically (a client-minted id is returned immediately with `synced: false`), the write is persisted
   to the offline queue (`pending` becomes 1), and zero requests reach the server.
2. **Given** an offline-created node sitting in the queue, **When** the page is reloaded (a fresh runtime is
   built over the same persisted localStorage-backed store), **Then** the pending write is still there
   (`pending` is still 1) — queue state survives the reload because it lives in the store, not in memory.
3. **Given** a queued offline write and the first replay's ack is dropped (the server applied the write but
   the client never saw the 2xx), **When** connectivity returns and the queue is flushed again, **Then** the
   write replays under its stable Idempotency-Key, the server deduplicates it, the queue drains to zero, and
   the server registers EXACTLY ONE effect (no duplicate node).
4. **Given** the web app is online, **When** the member creates a node, **Then** the write is enqueued and
   immediately flushed, the create reaches the server, and `synced` is `true` with the queue back at zero.

---

### User Story 2 - See connectivity and pending-write status (Priority: P2)

A workspace member working in the web app wants to know whether they are online and whether any of their
writes are still waiting to sync, so they can trust that nothing is lost before they close the tab. This
story adds a header pill that reads the engine's live online state and pending-write count and shows one of
three states: **Offline**, **Syncing N** (online with N queued writes draining), or **Synced** (online,
queue empty). The pill subscribes to the engine, so it updates as writes are queued and drained without a
manual refresh.

**Why this priority**: Offline-first is only trustworthy if the user can see the queue state. It is P2
because the durability/exactly-once guarantee (US1) is correct with or without the indicator; the indicator
makes that correctness visible and is small, additive UI on top of the engine's existing `subscribe`/
`isOnline`/`pending` surface.

**Independent Test**: Render the `SyncIndicator` against a runtime whose engine reports a given online state
and pending count, and confirm the pill shows "Offline" when offline, "Syncing N" when online with N pending
writes, and "Synced" when online with an empty queue, with an accessible `role="status"` label.

**Acceptance Scenarios**:

1. **Given** the engine reports offline, **When** the header renders, **Then** the indicator shows "Offline"
   with the danger-colored dot and an accessible `aria-label` of `sync: Offline`.
2. **Given** the engine reports online with one or more queued writes, **When** the header renders, **Then**
   the indicator shows "Syncing N" (the live pending count).
3. **Given** the engine reports online with an empty queue, **When** the header renders, **Then** the
   indicator shows "Synced".
4. **Given** a write is queued and then drains, **When** the engine's pending count changes, **Then** the
   indicator updates automatically (it is subscribed to the engine), without a page reload.

---

### User Story 3 - Reconnect automatically flushes the queue (Priority: P2)

A workspace member who went offline and made writes does not want to think about syncing — when the browser
regains connectivity, queued writes should replay on their own. This story wires the browser's native
`online`/`offline` window events to the engine: going offline marks the engine offline; coming back online
marks it online and flushes the queue. Initial connectivity is detected from `navigator.onLine` when the
runtime is built.

**Why this priority**: It makes US1 automatic in the real browser (the engine's flush-on-reconnect is the
mechanism; this wiring is the trigger). P2 because the engine flushes correctly when told it is online by
any means; this story connects that to the browser so the member doesn't have to act.

**Acceptance Scenarios**:

1. **Given** the web runtime is constructed in a browser, **When** it initializes, **Then** the engine's
   initial online state is taken from `navigator.onLine` (defaulting to online when unavailable).
2. **Given** the app is running and the browser fires an `offline` event, **When** the event arrives, **Then**
   the engine is set offline (subsequent writes queue rather than send).
3. **Given** queued writes and the browser fires an `online` event, **When** the event arrives, **Then** the
   engine is set online and flushes the queue, replaying queued writes to the server.

---

### Edge Cases

- **Page reload mid-queue**: a reload builds a fresh runtime and a fresh engine, but over the same persisted
  store (localStorage on web), so pending writes survive and still replay (US1-2). State lives in the store,
  never only in memory.
- **Dropped ack (write applied, 2xx lost)**: the next flush re-sends under the same Idempotency-Key; the
  server deduplicates and the effect count stays at one (US1-3) — the OFFLINE-REPLAY invariant.
- **Duplicate enqueue of the same logical write**: the queue dedups by key, so the same intent is never
  stored twice (inherited from `OfflineMutationQueue.enqueue`).
- **Re-entrant / repeated flush**: `flush()` is safe to call repeatedly and a concurrent flush is a no-op
  (inherited from the queue's `flushing` guard), so overlapping reconnect events do not double-send.
- **No localStorage (SSR / node test env)**: when `globalThis.localStorage` is absent, the runtime falls
  back to an in-memory store rather than throwing, so the app still constructs (tests pass a
  `MemoryKeyValueStore` explicitly).
- **No navigator (non-browser host)**: initial connectivity defaults to online when `navigator.onLine` is
  unavailable.
- **Subscriber lifecycle**: a component that unsubscribes from the engine stops receiving change
  notifications (no leaked updates after unmount).
- **Transient vs permanent replay failure**: a transient failure during replay is retained for the next
  flush; a permanent failure is dropped and reported (inherited from the queue's outcome classification),
  so a poison write does not block the queue forever.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a single offline-first write engine (`SyncEngine`) in the shared
  `@novaflow/api-client` package, used by BOTH web and mobile, so offline-write behavior is implemented once
  and not duplicated per platform.
- **FR-002**: A web node create MUST route through the `SyncEngine` (not directly through `client.createNode`):
  the write is enqueued with a client-minted id that is BOTH the resource id and the Idempotency-Key, and is
  persisted through a `KeyValueStore`.
- **FR-003**: When the engine is online, a create MUST enqueue and then immediately flush so the write
  reaches the server; the returned result MUST report `synced: true` only when the queue has drained.
- **FR-004**: When the engine is offline, a create MUST be accepted optimistically — the client-minted id is
  returned immediately with `synced: false` and the write is retained in the queue — and MUST NOT contact the
  server.
- **FR-005**: Queued web writes MUST be persisted to a localStorage-backed store on the web so they survive a
  page reload; a fresh runtime built over the same store MUST still see the pending writes.
- **FR-006**: On reconnect, queued writes MUST replay to EXACTLY ONE server effect — surviving a page reload
  (fresh runtime over the same store) and a dropped ack — by replaying under the stable Idempotency-Key so the
  server deduplicates (the OFFLINE-REPLAY safety invariant).
- **FR-007**: The engine MUST expose `subscribe(listener)` returning an unsubscribe function, and MUST notify
  subscribers when its state changes (a write enqueued, a flush completed, online state toggled), so the UI can
  react without polling.
- **FR-008**: The web header MUST render a connectivity/queue indicator that shows "Offline" when offline,
  "Syncing N" when online with N queued writes, and "Synced" when online with an empty queue, with an
  accessible `role="status"` and `aria-label`.
- **FR-009**: The indicator MUST stay live by subscribing to the engine's online state and pending count, and
  MUST clean up its subscription on unmount.
- **FR-010**: The web app MUST detect initial connectivity from `navigator.onLine` (defaulting to online when
  unavailable) when building the runtime's engine.
- **FR-011**: The web app MUST wire the browser's `online`/`offline` window events to the engine — `offline`
  sets the engine offline, `online` sets it online and flushes the queue — and MUST remove those listeners on
  unmount.
- **FR-012**: The web runtime MUST back the engine with a localStorage-backed `KeyValueStore` adapter in the
  browser, falling back to an in-memory store when localStorage is unavailable (SSR / node test env), and MUST
  allow tests to inject a store and an initial online state.
- **FR-013**: The mobile `SyncEngine` MUST become a thin subclass of the shared engine (retaining its
  `createTask` convenience method) with NO behavior change, so promoting the engine does not regress mobile.
- **FR-014**: The shared engine MUST also expose an edge-create path (`createEdge`) through the same queue and
  exactly-once mechanism, consistent with node creates.

### Key Entities *(include if feature involves data)*

- **SyncEngine** (shared, `@novaflow/api-client`): the offline-first write engine. Wraps an
  `OfflineMutationQueue`; mints client-side ids (which double as Idempotency-Keys), tracks online state,
  enqueues `createNode`/`createEdge` writes, flushes on demand or on reconnect, and notifies subscribers. Web
  and mobile both build on it.
- **Queued mutation** (in the `OfflineMutationQueue`): a persisted write intent — `{ key, spec, createdAt,
  attempts }` — keyed by the client-minted id. The `key` is both the dedup key for enqueue and the
  Idempotency-Key for replay; it is stable across reloads and reconnects.
- **KeyValueStore** (port): durable client state. Backed by `LocalStorageKeyValueStore` (web), AsyncStorage
  (mobile), or `MemoryKeyValueStore` (tests / fallback). The offline queue persists here under the
  `novaflow:mq:` prefix.
- **CreateResult**: `{ id, synced }` returned by `createNode` — the optimistic id plus whether the write has
  reached the server (true) or is queued offline (false).
- **Sync status** (UI): `{ online, pending }` derived from the engine and consumed by the header indicator.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A node created in the web app while offline results in EXACTLY ONE node on the server after
  reconnect — across a page reload and a dropped ack — in 100% of replay cases (zero duplicates, zero loss),
  proven by the named OFFLINE-REPLAY invariant at both the web-runtime and shared-engine levels.
- **SC-002**: An offline web create is never silently lost: 100% of offline creates are persisted to the
  queue and survive a page reload (a fresh runtime over the same store still shows them pending), where today
  the offline-loss rate is effectively 100% (the create simply failed).
- **SC-003**: The offline-write engine exists once and is shared by web and mobile — mobile's engine becomes
  a thin subclass with zero behavior change, and the mobile suite stays green after the refactor (no
  per-platform duplication of offline logic).
- **SC-004**: A member can see, at a glance in the header, whether they are offline, syncing N writes, or
  fully synced, and that indicator updates automatically as writes drain (no manual refresh).
- **SC-005**: On regaining connectivity in a real browser, queued web writes replay automatically (no user
  action required) via the wired `online` event.

## Assumptions

- The api-client `OfflineMutationQueue` (021) and its exactly-once / Idempotency-Key mechanism already exist
  and are reused unchanged; this feature builds the `SyncEngine` over that queue and routes web writes through
  it. It introduces no new queue persistence logic.
- The mobile `SyncEngine` (029) is the prior art; this feature PROMOTES that engine into `@novaflow/api-client`
  and reduces mobile's class to a thin `createTask` subclass — no behavior change, mobile suite stays green.
- The web SPA foundation (023) and its surfaces / `useCreateNode` hook (024) already exist; this feature
  re-points `useCreateNode` at the engine and adds the indicator + reconnect wiring. Other web write call
  sites beyond node create are out of scope for this slice (the engine also supports `createEdge`, but the
  web hook routed in this feature is node create).
- localStorage is the web persistence backend; when it is unavailable (SSR / node test env) the runtime falls
  back to an in-memory store. Tests inject a `MemoryKeyValueStore` and an explicit `online` flag for
  determinism.
- Initial connectivity is read from `navigator.onLine`; the `online`/`offline` window events drive
  subsequent transitions. A non-browser host defaults to online.
- Conflict resolution, CRDT op replay, and update/delete write paths are out of scope for this feature, which
  covers offline-queued create writes routed through the shared engine.
- Safety invariant guarding this feature: **OFFLINE-REPLAY** — a write created offline syncs to exactly one
  server effect after reconnect, across a reload (fresh runtime / same persisted store) and a dropped ack —
  proven by named invariant tests at the web-runtime level and the shared-engine level (constitution
  Principle VI Idempotency & exactly-once; frontend Art. 4 offline-first; Principle X shared core / thin
  shells).
