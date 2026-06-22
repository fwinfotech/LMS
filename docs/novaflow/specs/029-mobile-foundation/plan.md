# Implementation Plan: Mobile Foundation — Offline Sync Engine Core

**Branch**: `029-mobile-foundation` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/029-mobile-foundation/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged feature (commit `9f269fc`). It describes
what the code on `main` actually does; it invents nothing.

## Summary

Stand up the **tested mobile core** for the NovaFlow React Native app — `@novaflow/mobile` — by reusing
the shared client/view packages rather than building a second offline engine. Three framework-agnostic,
node-tested pieces plus one deferred reference shell:

1. **`SyncEngine` (P1)** — a thin engine that composes the shared `@novaflow/api-client`
   `OfflineMutationQueue` + `clientSender` (offline-first writes, idempotency-keyed exactly-once replay)
   and adds a `createTask(properties)` convenience enqueueing `createNode({ type: 'Task', ... })`. The
   offline-first trust property —
   **OFFLINE-REPLAY** — is proven by a named invariant test: a task created offline reaches the server
   exactly once after reconnect, across an app restart and a dropped ack.
2. **`AsyncStorageKeyValueStore` (P1)** — implements the shared `KeyValueStore` port over an injected
   `AsyncStorageLike` device store (RN AsyncStorage on device; `MemoryAsyncStorage` in node), so all
   durable mobile state lives behind a port and the core needs no native module to run or to be tested.
3. **`myDay()` (P2)** — a pure selector bucketing task nodes into `overdue` / `today` / `upcoming` /
   `noDate` against an injected "now", PARTITIONing the input (every task in exactly one section), with
   the due date read via `@novaflow/view-blocks`.

Plus **`native/App.tsx`** — a reference single-screen My Day shell wiring the core to RN. It imports
`react-native`, which needs Metro + Xcode/Android SDK, so it is **excluded from the static gate**
(`tsconfig` includes only `src`); RN device packaging is a deferred follow-up.

**Technical approach**: a new workspace package `apps/mobile` that depends only on `@novaflow/api-client`
and `@novaflow/view-blocks` (workspace:*). No new offline/replay/persistence engine, no backend change,
no migration — the queue, idempotency replay, KeyValueStore port, and client are reused from
`@novaflow/api-client`; the view-node and date-reading come from `@novaflow/view-blocks`. The mobile core
adds only the `createTask` convenience, the AsyncStorage adapter, and the My Day selector. The named
safety invariant — **OFFLINE-REPLAY** — ships as its own `*.invariant.test.ts` in this feature.

## Technical Context

**Language/Version**: TypeScript (strict, `type: module`) on Node for the gated core and its tests; the
excluded `native/App.tsx` targets React Native (browser-like RN runtime) but is not compiled by the gate.

**Primary Dependencies**: `@novaflow/api-client` (workspace:*) — `OfflineMutationQueue` + `clientSender`
(offline queue + replay), `MemoryKeyValueStore` / `KeyValueStore` port, `uuidGenerator` / `IdGenerator`,
`CreateNodeInput` / `FlushResult`, `NovaFlowClient`, `MemoryAuthProvider`, `Transport`/`HttpResponse`,
`Properties`, `QueuedMutation` (reused by tests/shell); `@novaflow/view-blocks` (workspace:*) — `ViewNode`,
`readDate`. Test-only:
Vitest. The deferred shell additionally imports `react`, `react-native`, and
`@react-native-async-storage/async-storage` — none of which are dependencies of the gated package
(`package.json` lists only the two workspace packages), since `native/` is outside the gate.

**Storage**: No database. Durable device state goes through the `KeyValueStore` port, implemented by
`AsyncStorageKeyValueStore` over an injected `AsyncStorageLike` (RN AsyncStorage on device;
`MemoryAsyncStorage` in tests and as a no-persistence default). The offline queue's persistence model is
owned by `@novaflow/api-client`; this feature only supplies the device-side store adapter.

**Testing**: Vitest projects — `unit` (`AsyncStorageKeyValueStore` round-trip + prefix listing;
`myDay` bucketing **and** its PARTITION property) and `invariants` (the named **OFFLINE-REPLAY** test,
including online-create-syncs-immediately). All run in node with the in-memory device store; no
`TEST_DATABASE_URL` and no native toolchain are required. 4 unit + 2 invariant tests for this feature.

**Target Platform**: The gated core is platform-neutral plain TypeScript (runs under node and, by
construction, in an RN JS runtime). The deferred shell targets iOS/Android via React Native + Metro.

**Project Type**: Mobile app core (shared-logic package + an excluded reference RN shell) within the
NovaFlow pnpm + Turborepo monorepo.

**Performance Goals**: None specific to this feature beyond determinism — `myDay` takes an injected
`todayMs` and the engine an injected clock so behaviour is reproducible; the selector is a single linear
pass over the task list.

**Constraints**: Offline-first — a write captured offline must reach the server exactly once after
reconnect, surviving a restart and a dropped ack (OFFLINE-REPLAY). Shared core, thin shells — new client
logic must not be duplicated per platform (Principle X); all durable state behind the injectable port; no
native module in the gated core. Strict TypeScript; the static gate (`typecheck` / `lint` / `build`) must
pass with no native toolchain.

**Scale/Scope**: Small — one new package, ~4 source files in `src/` plus a barrel, 4 unit + 2 invariant
tests, and one excluded reference shell. No new package beyond `apps/mobile`; no backend, no migration.

## Constitution Check

*GATE: re-checked against the as-built code. Only the principles this feature genuinely touches are
listed; each is PASS with the real code that satisfies it.*

- **VI. Idempotency & exactly-once** — PASS. This is the heart of the feature. `SyncEngine.createTask`
  mints a client-side id used as BOTH the node id and the `Idempotency-Key` and enqueues a `createNode`
  mutation keyed by it; the SyncEngine's own `OfflineMutationQueue` (over the `KeyValueStore`) persists
  the write and replays it on reconnect via `clientSender` → `client.createNode(input, { idempotencyKey })`
  under that key, so the server dedups a retry. The named
  invariant test `apps/mobile/src/sync/sync-engine.invariant.test.ts` (**OFFLINE-REPLAY**) proves a task
  created offline reaches the server **exactly once** across an app restart (a fresh engine over the same
  store) and a dropped first acknowledgement, and that an online create syncs immediately.
- **X. Clean / hexagonal architecture** — PASS. The mobile core is framework-agnostic plain TypeScript
  reused by the device shell; React Native is confined to the excluded `native/App.tsx`, not the gated
  logic. Durable state goes through the `KeyValueStore` **port** (`AsyncStorageKeyValueStore` over an
  injected `AsyncStorageLike`), never a directly imported native module — domain has no infrastructure
  dependency. The offline engine, queue, and client are **reused** from `@novaflow/api-client` and the
  view-node/date logic from `@novaflow/view-blocks` (shared core, thin shells), not duplicated. Strict TS;
  `tsconfig.json` includes only `src` so the gate stays toolchain-free.
- **IX. API & error discipline** — PASS (inherited, reused). Mobile writes go over the shared
  `NovaFlowClient`, which unwraps the `{ data, meta }` envelope and maps `{ error: { code } }` to typed
  errors with single-shot 401 refresh; this feature adds no new transport and does not bypass that
  discipline. The reference shell tolerates offline read failures (keeps the last snapshot) rather than
  blank-screening.

Not touched by this feature (no gate impact): **I** Graph integrity (no new graph traversal/aggregate —
it creates `Task` nodes through the shared path), **II** Workspace isolation (the shared client carries
workspace context; this feature adds no new server data path), **III** Authorization (server is the sole
authority; the shell uses the existing `MemoryAuthProvider` stand-in), **IV** CRDT (no collaborative ops
here — scalar task creates), **V** Temporal/append-only (no audit/history mutation), **VII** Sandbox &
egress (no untrusted code), **VIII** Privacy/E2EE (no E2EE-sensitive path). The feature relies on the
constitution's standing suite for the inherited guarantees and ships its OWN named invariant
(**OFFLINE-REPLAY**) for the property it claims, satisfying the invariant-first gate.

## Project Structure

### Documentation (this feature)

```text
specs/029-mobile-foundation/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ — no open research question, no schema, and the task-node /
offline-queue contracts already live in `@novaflow/api-client` and `@novaflow/view-blocks`.)

### Source Code (repository root) — real monorepo paths from the merged feature

```text
apps/mobile/
├── package.json                              # NEW: @novaflow/mobile (private, ESM); deps:
│                                             #   @novaflow/api-client + @novaflow/view-blocks (workspace:*);
│                                             #   scripts: typecheck/lint/build all target src only
├── tsconfig.json                             # NEW: extends ../../tsconfig.base.json; include: ["src"]
│                                             #   (native/ deliberately excluded from the gate)
├── README.md                                 # NEW: what's in the gate (src/) vs deferred (native/);
│                                             #   device run instructions; OFFLINE-REPLAY + PARTITION notes
├── src/
│   ├── index.ts                              # NEW: public barrel — re-exports myDay/MyDaySections,
│   │                                         #   AsyncStorageKeyValueStore/AsyncStorageLike/
│   │                                         #   MemoryAsyncStorage, SyncEngine/CreateResult/SyncEngineOptions
│   ├── sync/
│   │   ├── sync-engine.ts                    # NEW: SyncEngine composes api-client OfflineMutationQueue +
│   │   │                                     #   clientSender; adds createTask(properties) →
│   │   │                                     #   enqueue createNode({type:'Task',...}); pending/flush/setOnline
│   │   └── sync-engine.invariant.test.ts     # NEW: NAMED INVARIANT — OFFLINE-REPLAY (exactly-once across
│   │                                         #   restart + dropped ack); + online-create-syncs-immediately
│   ├── storage/
│   │   ├── async-storage.ts                  # NEW: AsyncStorageLike port; AsyncStorageKeyValueStore
│   │   │                                     #   (KeyValueStore over injected store); MemoryAsyncStorage
│   │   └── async-storage.unit.test.ts        # NEW: round-trip get/set/delete; keys() + prefix listing
│   └── selectors/
│       ├── my-day.ts                         # NEW: myDay(tasks, todayMs, dueField?) → overdue/today/
│       │                                     #   upcoming/noDate; UTC day boundaries; reads due via
│       │                                     #   view-blocks readDate
│       └── my-day.unit.test.ts               # NEW: bucketing + PARTITION (every task in exactly one section)
└── native/
    └── App.tsx                               # NEW but EXCLUDED FROM GATE: reference RN My Day shell wiring
                                              #   the core (NovaFlowClient + SyncEngine + AsyncStorage + myDay)

# Reused UNCHANGED by this feature (no edits here):
packages/api-client/src/
├── offline-queue.ts                          # REUSE: OfflineMutationQueue + clientSender + FlushResult
│                                             #   (persistence + idempotency-keyed replay)
├── storage.ts                                # REUSE: KeyValueStore port (implemented by the adapter) +
│                                             #   MemoryKeyValueStore (engine default store)
├── ids.ts                                    # REUSE: uuidGenerator / IdGenerator (client-minted id == key)
├── client.ts                                 # REUSE: NovaFlowClient (createNode envelope/typed-error/refresh)
└── (MemoryAuthProvider, Transport, HttpResponse, Properties, CreateNodeInput, QueuedMutation) — tests/shell
packages/view-blocks/src/
└── (ViewNode, readDate)                      # REUSE: view-node shape + due-date reading for myDay

# Lockfile touched by adding the package:
pnpm-lock.yaml                                # +@novaflow/mobile workspace entry
```

**Structure Decision**: A new `apps/mobile` package holding the **mobile core in `src/`** (gated,
node-tested) and a **reference RN shell in `native/`** (excluded from the gate). The split is enforced by
`tsconfig.json` (`include: ["src"]`) and the `package.json` scripts targeting only `src`, so the static
gate compiles and tests the framework-agnostic core with no Metro and no native toolchain, while the shell
documents device wiring. No new package beyond `apps/mobile`; the offline engine, queue, KeyValueStore
port, client, and view-node/date logic are reused from `@novaflow/api-client` and `@novaflow/view-blocks`
in line with Principle X (shared core, thin shells).

## Complexity Tracking

No constitutional deviations. The feature adds one package that strictly reuses the existing shared client
and view packages — it introduces no new offline/replay/persistence engine, no backend change, no
migration, and no new architectural pattern. The one intentional, constitution-aligned choice — excluding
`native/` from the gate — is the "ports before runtimes / shared core, thin shells" pattern, not a
deviation: the tested core ships now, and the RN device runtime is a documented, deferred follow-up.
Complexity Tracking is therefore not applicable.
