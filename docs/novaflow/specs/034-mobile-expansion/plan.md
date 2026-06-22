# Implementation Plan: Mobile Expansion — Optimistic Offline Rendering & Multi-Screen Shell

**Branch**: `034-mobile-expansion` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/034-mobile-expansion/spec.md`

## Summary

Make queued offline writes a first-class, renderable thing on mobile and grow the bare React Native
app from a single reference screen into a three-screen shell — closing the report caveat that "mobile
is only the core + one reference screen." The tested mobile core (offline-first `SyncEngine`,
`AsyncStorageKeyValueStore`, `myDay()`) already shipped in 029-mobile-foundation; before this feature
an offline create was queued but invisible to the UI until it synced. Three thin slices over already-
built foundations:

1. **Expose the queue (P1, api-client)** — add `SyncEngine.pendingMutations()` to the shared
   `@novaflow/api-client` engine, a one-line delegate to the existing `OfflineMutationQueue.pending()`,
   so any client can read the not-yet-synced writes and render optimistic state. No new persistence.
2. **Optimistic merge selector (P1, mobile core)** — add a pure, framework-agnostic
   `apps/mobile/src/selectors/optimistic.ts`: `optimisticTasks()` surfaces the queued `createNode`-Task
   mutations as renderable `ViewNode`s flagged `pending: true`, and `mergeTasks()` merges them with the
   server tasks deduped by the client-minted id so an offline create renders instantly and collapses to
   exactly one confirmed card once the server has the same id (server wins). This is the named safety
   invariant **OPTIMISTIC-DEDUP**, proven by a new invariant test in the mobile package.
3. **Multi-screen RN shell (P1, native)** — grow `apps/mobile/native/App.tsx` from one reference screen
   into a tabbed three-screen app (My Day · Board · Capture), each screen wired straight to the shared
   gated core: `myDay()` and `buildKanban()` from `@novaflow/view-blocks` rendering the `mergeTasks()`
   output with a "pending" marker, and `SyncEngine.createTask` for offline capture. The `native/` shell
   stays excluded from the static CI gate (no native toolchain in CI); it carries no new logic.

**Technical approach**: extend two existing surfaces and add one pure selector module — create no new
package. The only `@novaflow/api-client` change is the one-line `pendingMutations()` read accessor on
the existing `SyncEngine` (`sync-engine.ts`); `OfflineMutationQueue.pending()` already exists and is
reused unchanged. The merge/selector logic lands in the gated, node-tested mobile core
(`apps/mobile/src/selectors/optimistic.ts`), depends only on `@novaflow/api-client` (`QueuedMutation`)
and `@novaflow/view-blocks` (`ViewNode`), and is exported from `apps/mobile/src/index.ts`. The RN shell
(`apps/mobile/native/App.tsx`) is presentation over that core and remains outside the gate. The named
safety invariant — **OPTIMISTIC-DEDUP** — is proven by a new invariant test
(`apps/mobile/src/selectors/optimistic.invariant.test.ts`, 5 assertions).

## Technical Context

**Language/Version**: TypeScript (strict) — the mobile core (`apps/mobile/src`) and the api-client run
in the Node test env; the `native/` shell targets the React Native runtime (bare RN), per the locked
stack.

**Primary Dependencies**: `@novaflow/api-client` (`SyncEngine`, `OfflineMutationQueue`,
`QueuedMutation`, `MutationSpec`, `NovaFlowClient`, `MemoryAuthProvider`); `@novaflow/view-blocks`
(`ViewNode`, `myDay`/`MyDaySections`, `buildKanban`/`KanbanView`/`KanbanColumn`); the mobile package's
own `SyncEngine` subclass (adds `createTask`) and `AsyncStorageKeyValueStore` (both from
029-mobile-foundation, reused unchanged); `vitest` for tests. The `native/` shell additionally imports
`react-native` and `@react-native-async-storage/async-storage` — toolchain-only deps that keep it out
of the static gate.

**Storage**: No database, no migration, no schema change. The optimistic state is read from the
already-persisted offline queue (`OfflineMutationQueue` over a `KeyValueStore` — `AsyncStorage` on
device, `MemoryKeyValueStore`/`MemoryAsyncStorage` in tests). This feature only READS the queue; the
write/persistence path is unchanged from 029.

**Testing**: Vitest `unit` project (the pure `optimisticTasks`/`mergeTasks` selector behavior) and the
`invariants` project (the named **OPTIMISTIC-DEDUP** test,
`apps/mobile/src/selectors/optimistic.invariant.test.ts`, 5 assertions: Task-only extraction, key
fallback, render-once-pending, dedupe-server-wins, and order/flagging). The `native/App.tsx` shell is
intentionally NOT covered by automated tests — it is excluded from the static gate and validated by
manual on-device smoke; every view-model it renders is node-tested in the gated `src/` core.

**Target Platform**: iOS / Android via bare React Native (device shell, deferred packaging); Node for
the gated, node-tested mobile core and the api-client.

**Project Type**: Mobile app over shared framework-agnostic packages — `apps/mobile` (gated `src/`
core + deferred `native/` shell) reusing `packages/api-client` and `packages/view-blocks`.

**Performance Goals**: An offline-created task must render immediately (before any server round-trip).
`mergeTasks` is O(n+m) over the server tasks and queued mutations (a single `Set` of server ids, one
pass each), so the optimistic merge adds no perceptible latency to a screen render.

**Constraints**: Offline-capable (the queue is the source of optimistic truth); the shell never blank-
screens on an offline read — a failed task query keeps the last server snapshot and still re-reads the
local pending mutations (Principle IX, UI never blank-screens); offline create replays to exactly one
server effect (the existing OFFLINE-REPLAY write guarantee) and renders to exactly one card
(OPTIMISTIC-DEDUP, the matching read guarantee); the merge/selector code carries zero React/RN
dependency (Principle X, shared core / thin shell).

**Scale/Scope**: Tiny surface — one read accessor in `packages/api-client`, one ~41-line pure selector
module + its invariant test in `apps/mobile/src`, a one-line entrypoint export, and the `native/`
shell rework (3 screens). No new package, no migration, no new write path.

## Constitution Check

*GATE: re-checked after the design below. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. This feature adds no new model and does
  not denormalize: optimistic tasks are `ViewNode`s minted from the queued `createNode` Task intents
  and are deduped against the server's nodes by the single client-minted id (one node, many views — no
  duplication). The feature ships its own named safety invariant, **OPTIMISTIC-DEDUP** — a queued
  offline task renders instantly but shows EXACTLY ONCE once the server confirms it (same id), never as
  both a pending and a confirmed card — proven by
  `apps/mobile/src/selectors/optimistic.invariant.test.ts` (5 assertions).
- **VI. Idempotency & exactly-once** — PASS. The client-minted id is BOTH the node id and the offline
  queue's Idempotency-Key (existing OFFLINE-REPLAY: a queued write replays to exactly one server effect
  across restarts and dropped acks). This feature provides the matching RENDER half: `mergeTasks`
  dedupes by that same id so the create that replayed exactly-once on the WRITE side also renders
  exactly-once on the READ side. A dropped-ack replay therefore never resurrects as a second pending
  card. No new write/idempotency surface is introduced — `pendingMutations()` is a read accessor over
  the existing queue.
- **IX. API & error discipline** — PASS. The shell never blank-screens: `App.tsx`'s `refresh()`
  swallows a failed `client.query('tasks')` and keeps the last server snapshot, then always re-reads
  `pendingMutations()`, so an offline refresh still shows queued captures (FR-017, SC-006). The header
  surfaces queue state explicitly ("N pending" / "synced") and the shell re-renders on `SyncEngine`
  change notifications via `subscribe()`. The underlying client already unwraps `.data` and maps
  `{ error: { code } }` to typed errors (unchanged here).
- **X. Clean / hexagonal architecture (NON-NEGOTIABLE for this feature)** — PASS. New client logic
  lives in shared, framework-agnostic packages, not duplicated per platform: `pendingMutations()` is on
  the shared `@novaflow/api-client` `SyncEngine`, and the optimistic merge/selector lives in the gated
  `apps/mobile/src` core with NO React/RN import — it depends only on `@novaflow/api-client`
  (`QueuedMutation`) and `@novaflow/view-blocks` (`ViewNode`), is node-testable, and is exported from
  the package entrypoint. The RN `native/App.tsx` shell is thin presentation over that core (it adds no
  logic that isn't gated in `src/`) and is excluded from the static gate by design (documented in
  `apps/mobile/README.md`). Strict TypeScript throughout.

Not touched by this feature (no gate impact): **II Multi-tenancy** (no new query path — the device
points at a single dev workspace via the existing `MemoryAuthProvider`; isolation is the sync-server's
concern, unchanged here), **III Authorization** (no protected action added — reads/captures flow
through the existing principal), **IV CRDT correctness** (no collaborative ops; "server wins on
conflict" here is a whole-record win by id at the view layer, explicitly NOT a field-level CRDT merge —
spec Assumptions), **V Temporal/append-only**, **VII Sandbox & egress**, **VIII Privacy & E2EE** — this
feature adds no audit/history mutation, no untrusted code, and no E2EE-sensitive data path.

## Project Structure

### Documentation (this feature)

```text
specs/034-mobile-expansion/
├── spec.md              # Feature spec (already authored)
├── plan.md              # This file
└── tasks.md             # Dependency-ordered tasks (as-built)
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, and
the queue/view-model contracts already exist in the codebase and the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/api-client/src/
└── sync-engine.ts                                  # EXTEND: add pendingMutations(): Promise<QueuedMutation[]>
                                                    #   — a one-line delegate to the existing queue.pending();
                                                    #   import QueuedMutation type. (FR-001, Principles VI, X)

apps/mobile/src/
├── selectors/
│   ├── optimistic.ts                               # NEW: OptimisticTask (ViewNode + pending:boolean);
│   │                                               #   optimisticTasks(mutations) — Task-only, key fallback;
│   │                                               #   mergeTasks(serverTasks, mutations) — dedupe by id,
│   │                                               #   server wins, server-first stable order.
│   │                                               #   (FR-002..FR-010; no React/RN import)
│   ├── optimistic.invariant.test.ts                # NEW: NAMED INVARIANT OPTIMISTIC-DEDUP (5 assertions)
│   └── my-day.ts                                   # REUSE: re-exports myDay()/MyDaySections from view-blocks
└── index.ts                                        # EXTEND: export mergeTasks, OptimisticTask, optimisticTasks

apps/mobile/native/
└── App.tsx                                         # REWORK: single screen → tabbed 3-screen shell
                                                    #   (My Day · Board · Capture); header pending/synced
                                                    #   badge; refresh() keeps snapshot on offline error +
                                                    #   re-reads pendingMutations(); subscribe() reactivity;
                                                    #   renders mergeTasks() via myDay()/buildKanban();
                                                    #   capture via SyncEngine.createTask.
                                                    #   (FR-011..FR-018) — EXCLUDED from the static gate

apps/mobile/
└── README.md                                       # EDIT: document mergeTasks/optimisticTasks in the gated
                                                    #   core and the multi-screen native/ shell + why it's
                                                    #   excluded from the gate (FR-018)
```

Reused unchanged (no edits this feature):

```text
packages/api-client/src/offline-queue.ts           # REUSE: OfflineMutationQueue.pending(), QueuedMutation,
                                                    #   MutationSpec, idempotency-keyed exactly-once replay
packages/view-blocks/src/types.ts                  # REUSE: ViewNode (id, type, properties)
packages/view-blocks/src/kanban.ts                 # REUSE: buildKanban / KanbanView / KanbanColumn
packages/view-blocks/src/my-day.ts                 # REUSE: myDay / MyDaySections (PARTITION)
apps/mobile/src/sync/sync-engine.ts                # REUSE: mobile SyncEngine subclass (createTask), from 029
apps/mobile/src/storage/async-storage.ts           # REUSE: AsyncStorageKeyValueStore, from 029
```

**Structure Decision**: Mobile-over-shared-packages layout on the existing NovaFlow monorepo. **No new
package is created.** `packages/api-client` gains one read accessor (`pendingMutations()`); the new
optimistic logic lives entirely in the gated `apps/mobile/src` core (one new selector module + its
invariant test, plus one entrypoint export); the `apps/mobile/native/App.tsx` shell is reworked as thin
presentation and stays outside the static gate (Metro + Xcode/Android SDK are not in CI). Everything
else is reuse, in line with Principle X (shared core, thin shells) and the spec's "adds no new
persistence / no new write path" constraint.

## Complexity Tracking

No constitutional deviations. This feature strictly extends an existing engine with one read accessor,
adds one pure framework-agnostic selector module (with its named invariant test) to the already-gated
mobile core, and reworks a shell that is — by prior, documented design — outside the static gate. It
introduces no new package, no migration, no new write/persistence path, and no new architectural
pattern. The one deliberate, pre-existing deviation it inherits — `native/` excluded from the static
gate because CI has no native toolchain (Metro/Xcode/Android SDK) — is documented in
`apps/mobile/README.md` and the spec Assumptions; the logic the shell renders is fully gated and
node-tested in `src/`, so no gating coverage is lost. Complexity Tracking is therefore not applicable.
