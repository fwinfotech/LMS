# Implementation Plan: Route Web Writes Through the Offline Queue

**Branch**: `027-web-offline-queue` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/027-web-offline-queue/spec.md`

## Summary

Close the report caveat "web does not yet route writes through the offline queue" and bring the web SPA into
compliance with frontend constitution Art. 4 (offline-first) and the constitution's Idempotency & exactly-once
principle. The api-client already shipped the `OfflineMutationQueue` (021) and mobile already routed its writes
through a local `SyncEngine` (029); the web SPA (023/024), however, called `client.createNode` directly, so an
offline web write simply failed and was lost. This feature delivers that fix in three slices over already-built
foundations, with NO new persistence logic:

1. **One shared offline-first engine (foundational)** — promote the mobile `SyncEngine` into the shared
   `@novaflow/api-client` package so web and mobile build on ONE engine; add `subscribe(listener)` for UI
   reactivity; reduce mobile's class to a thin subclass that keeps only its `createTask` convenience method
   (no behavior change). The shared engine wraps the existing `OfflineMutationQueue`, mints a client-side id
   that is BOTH the resource id and the Idempotency-Key, and supports `createNode`/`createEdge`/`flush`/
   `setOnline`/`pending`/`isOnline`.

2. **Route web writes through the engine (P1)** — add a `LocalStorageKeyValueStore` adapter (the api-client
   `KeyValueStore` port backed by Web Storage) and build the engine into the web `Runtime`, backed by
   localStorage with initial connectivity read from `navigator.onLine`. Re-point `useCreateNode` at
   `engine.createNode` instead of `client.createNode`. An offline create is now persisted to the queue and
   replays to exactly one server effect on reconnect — across a page reload and a dropped ack
   (**OFFLINE-REPLAY**).

3. **Connectivity UI + reconnect wiring (P2)** — a header `SyncIndicator` pill (Offline / Syncing N / Synced)
   that subscribes to the engine's online state and pending count; and a `useOnlineDetection` hook that wires
   the browser's `online`/`offline` window events to the engine, flushing the queue on reconnect.

**Technical approach**: extend two existing packages/apps, create no new package and no migration. The shared
engine lands in `packages/api-client/src/sync-engine.ts` over the existing `OfflineMutationQueue` (reused
unchanged). The web changes are confined to `apps/web` (a localStorage adapter, runtime wiring, a sync hook
file, a header pill, and the one-line `useCreateNode` re-point). Mobile changes are confined to
`apps/mobile/src/sync/sync-engine.ts` (now a 14-line subclass). The named safety invariant — **OFFLINE-REPLAY**
— is proven by two new invariant tests: at the shared-engine level
(`packages/api-client/src/sync-engine.invariant.test.ts`) and at the web-runtime level
(`apps/web/src/lib/runtime.sync.invariant.test.ts`).

## Technical Context

**Language/Version**: TypeScript (strict) on the browser (web SPA, Vite) and Node/React Native (mobile, the
promoted engine), per the locked stack.

**Primary Dependencies**: `@novaflow/api-client` — `OfflineMutationQueue` + `clientSender` + `FlushResult`
(`offline-queue.ts`, reused unchanged), `KeyValueStore` port + `MemoryKeyValueStore` (`storage.ts`),
`uuidGenerator`/`IdGenerator` (`ids.ts`), `NovaFlowClient` (`client.ts`), and the new `SyncEngine`
(`sync-engine.ts`); React 19 + Vite + TanStack Query + Zustand (web) — `useMutation`/`useQueryClient`,
`useEffect`/`useState`, the existing `Runtime`/`runtime-context` and `theme`; bare React Native (mobile) — the
thin `SyncEngine` subclass over the shared engine, backed on device by AsyncStorage.

**Storage**: Browser **localStorage** on web via the new `LocalStorageKeyValueStore` (the api-client
`KeyValueStore` port), falling back to `MemoryKeyValueStore` when `globalThis.localStorage` is absent (SSR /
node test env). The offline queue persists under the existing `novaflow:mq:` prefix. AsyncStorage on mobile
(unchanged). **No database, no migration, no schema change, no new persistence logic** — this feature reuses
the existing `OfflineMutationQueue` over a new client-side store adapter.

**Testing**: Vitest projects — `unit` (the `LocalStorageKeyValueStore` round-trip / prefix-list,
`apps/web/src/lib/local-storage.unit.test.ts`); `invariants` (the named **OFFLINE-REPLAY** invariant at the
shared-engine level, `packages/api-client/src/sync-engine.invariant.test.ts`, plus a `subscribe` notification
assertion; and at the web-runtime level, `apps/web/src/lib/runtime.sync.invariant.test.ts`). The mobile suite
is re-run after the refactor to prove zero behavior change. DB-backed tests are not involved (this is a
client-side feature).

**Target Platform**: Modern-browser web SPA (Vite); React Native mobile for the shared-engine refactor. The
sync-server is untouched.

**Project Type**: Web application — React SPA (`apps/web`) and React Native app (`apps/mobile`) over shared
client packages (`packages/api-client`). No backend change.

**Performance Goals**: No per-feature latency target. The engine adds an enqueue + (online) immediate flush per
create; `subscribe` notifies on change only, so the indicator does not poll. No regression to existing create
latency when online.

**Constraints**: Offline-first — a write made offline MUST be durable and replay to EXACTLY ONE server effect
on reconnect, surviving a page reload (fresh runtime / same persisted store) and a dropped ack (Idempotency-Key
dedup). Shared core, thin shells — the offline-write engine exists once and is shared by web and mobile (no
per-platform duplication). The UI must surface queue state (no silent loss) and clean up its subscription /
listeners on unmount. Non-browser host (no `navigator`/`localStorage`) must not crash (online defaults to true;
store falls back to memory).

**Scale/Scope**: Small surface — one new shared engine file, one web localStorage adapter, one web sync-hook
file, one header pill, a one-line `useCreateNode` re-point, runtime wiring, and a mobile subclass reduction.
The feature routes the **node create** web write path; the engine also supports `createEdge` for parity. Other
web write call sites (update/delete, CRDT ops) are out of scope for this slice.

## Constitution Check

*GATE: re-checked after design below. All touched principles PASS.*

- **VI. Idempotency & exactly-once** — PASS. The core of the feature. Offline web mutations key by a
  client-minted id that is BOTH the resource id and the `Idempotency-Key`, and replay to exactly one server
  effect surviving reconnect. The engine wraps the existing `OfflineMutationQueue`, which (1) dedups on `key`
  at enqueue (`offline-queue.ts:66`) and (2) sends the `key` as the Idempotency-Key on replay
  (`client.createNode(m.spec.input, { idempotencyKey: m.key })`, `offline-queue.ts:153`), so a replay after a
  dropped ack produces exactly one effect. The named safety invariant guarding this feature is
  **OFFLINE-REPLAY**, proven at the shared-engine level
  (`packages/api-client/src/sync-engine.invariant.test.ts`) and at the web-runtime level
  (`apps/web/src/lib/runtime.sync.invariant.test.ts`) — each creates offline, simulates a restart over the same
  persisted store, reconnects with the first ack dropped, flushes again, and asserts `server.effects === 1`
  with the queue drained to zero. (FR-002, FR-003, FR-004, FR-006; SC-001, SC-002.)

- **X. Clean / hexagonal architecture** — PASS. The offline-write engine is implemented ONCE in the shared
  framework-agnostic `@novaflow/api-client` package and reused by both web and mobile; mobile's `SyncEngine`
  becomes a thin 14-line subclass that only adds `createTask`, with zero behavior change (proven by the still-
  green mobile suite). React components stay thin presentation: `SyncIndicator` reads `useSyncStatus` and
  renders a pill; `useCreateNode`/`useSyncStatus`/`useOnlineDetection` are thin hooks over the engine. The
  store is a port (`KeyValueStore`) with platform adapters (`LocalStorageKeyValueStore` on web,
  `MemoryKeyValueStore` fallback, AsyncStorage on mobile) — domain logic has no infrastructure dependency.
  Strict TypeScript throughout. (FR-001, FR-012, FR-013; SC-003.)

- **IX. API & error discipline** — PASS (client side). The engine routes through `NovaFlowClient`, which
  already unwraps `.data`, maps `{ error: { code } }` to typed errors, and triggers exactly one refresh+retry
  on 401 — the engine introduces no new transport behavior. The UI never blank-screens: the `SyncIndicator`
  surfaces offline/queued state with `role="status"` + `aria-label` so the user can trust nothing is lost
  before closing the tab, and a transient replay failure is retained for the next flush while a permanent
  failure is dropped and reported (inherited from the queue's outcome classification — a poison write does not
  block the queue). (FR-008, FR-009; SC-004.)

Frontend constitution **Art. 4 (offline-first)** is the article this feature delivers: a web write made while
disconnected is durable and replays to exactly one server effect on reconnect, exactly as mobile already had.

Not touched by this feature (no gate impact): I Graph integrity (no graph denormalization — writes go through
the existing create paths), II Multi-tenancy (the client already keys/purges by workspace; this feature adds no
new cross-workspace surface), III Authorization (no new authz; the server remains the authority for the replayed
writes), IV CRDT correctness (no collaborative ops — CRDT op replay is out of scope), V Temporal/append-only
(no history/audit mutation), VII Sandbox & egress (no untrusted code), VIII Privacy & E2EE (no E2EE-sensitive
data path added).

## Project Structure

### Documentation (this feature)

```text
specs/027-web-offline-queue/
├── spec.md              # Feature spec (already authored)
├── plan.md              # This file (/speckit.plan output)
└── tasks.md             # /speckit.tasks output
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, no new
endpoint. The offline-queue / idempotency contract already exists in `packages/api-client` and is reused
unchanged; the engine/store/result entities are captured in the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/api-client/src/
├── sync-engine.ts                          # NEW: shared offline-first SyncEngine over OfflineMutationQueue
│                                           #   — mints client id = Idempotency-Key; createNode/createEdge/
│                                           #   flush/setOnline/pending/isOnline/subscribe (CreateResult)
├── sync-engine.invariant.test.ts           # NEW: NAMED INVARIANT OFFLINE-REPLAY (engine level) + subscribe
├── index.ts                                # EDIT: export SyncEngine, SyncEngineOptions, CreateResult
├── offline-queue.ts                        # REUSE: OfflineMutationQueue / clientSender / FlushResult — no change
├── storage.ts                              # REUSE: KeyValueStore port + MemoryKeyValueStore — no change
├── ids.ts                                  # REUSE: uuidGenerator / IdGenerator — no change
└── client.ts                              # REUSE: NovaFlowClient (createNode/createEdge w/ idempotencyKey)

apps/web/src/
├── lib/
│   ├── local-storage.ts                    # NEW: LocalStorageKeyValueStore (KeyValueStore over Web Storage)
│   │                                       #   + StorageLike + browserLocalStorage() (null off-browser)
│   ├── local-storage.unit.test.ts          # NEW: unit — round-trip + list-by-prefix over a fake storage
│   ├── runtime.ts                          # EDIT: build SyncEngine into Runtime (localStorage store +
│   │                                       #   navigator.onLine; inject store/online in tests)
│   └── runtime.sync.invariant.test.ts      # NEW: NAMED INVARIANT OFFLINE-REPLAY (web runtime level)
├── hooks/
│   ├── use-sync.ts                         # NEW: useSyncEngine / useSyncStatus (subscribe) /
│   │                                       #   useOnlineDetection (online/offline window events)
│   └── use-node.ts                         # EDIT: useCreateNode routes through engine.createNode (not client)
└── components/
    ├── sync-indicator.tsx                  # NEW: header pill — Offline / Syncing N / Synced (role=status)
    └── app-shell.tsx                       # EDIT: mount <SyncIndicator/> in header + call useOnlineDetection()

apps/mobile/src/sync/
└── sync-engine.ts                          # EDIT: reduce to thin subclass of shared BaseSyncEngine
                                            #   (keeps createTask only) — no behavior change
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo. **No new package is
created** and **no migration**. The shared offline-write engine lands in the existing `packages/api-client`
(the locked home for cross-platform client logic); web wiring lands in `apps/web`; mobile shrinks to a subclass
in `apps/mobile`. `packages/api-client`'s `OfflineMutationQueue`/`storage`/`ids`/`client` are **reused
unchanged** — this feature builds the engine over them and adds a web `KeyValueStore` adapter. Everything else
is reuse, in line with Principle X (shared core, thin shells) and the spec's "introduces no new queue
persistence logic" constraint.

## Complexity Tracking

No constitutional deviations. This feature consolidates duplicated offline logic into ONE shared engine (a
net simplification: mobile's `SyncEngine` drops from ~78 lines to ~14), reuses the existing
`OfflineMutationQueue` and its idempotency mechanism unchanged, and introduces no new package, migration, or
architectural pattern. Complexity Tracking is therefore not applicable.
