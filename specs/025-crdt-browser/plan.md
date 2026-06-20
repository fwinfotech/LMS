# Implementation Plan: Browser-safe `@novaflow/crdt/browser` subpath

**Branch**: `025-crdt-browser` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/025-crdt-browser/spec.md`

## Summary

Add a second package entry, `@novaflow/crdt/browser`, that ships the full runtime-agnostic CRDT engine to
web/RN bundles WITHOUT the single Node-only symbol, `PgOpLogStore` (the only export that imports `pg` via
`@novaflow/database`). One new re-export module (`src/browser.ts`) surfaces `CrdtService`, the op-log model
+ `boundLocalLog`, the scalar LWW, and the Yjs adapter — re-exported from the SAME underlying modules as
the default entry, so the browser surface is a strict subset of the default surface minus `PgOpLogStore`.
`package.json` gains the `./browser` export (import → `dist/browser.js`, types → `dist/browser.d.ts`) and
`tsup` builds it as a second entry. The named safety invariant — **BROWSER-SAFE** — proves both halves:
the browser namespace exposes NO `PgOpLogStore`, and `CrdtService` over an in-memory `OpLogStore`
reconstructs a doc from two clients' offline ops deterministically (`load == load`).

**Technical approach**: no new package, no new engine logic, no migration. The feature is a thin packaging
slice over already-built engine modules: it adds a curated re-export entry and wires it into the package's
`exports` map and `tsup` config. The default `.` entry and the server's use of `PgOpLogStore` are
untouched. This unblocks the web doc editor (026), which constructs `CrdtService` over a browser-side
`OpLogStore` and cannot import an entry that references `pg`.

## Technical Context

**Language/Version**: TypeScript (strict), ESM. Runtime-agnostic library code consumed by Node
(sync-server, default entry) and browser/RN (web/mobile, browser entry), per the locked stack.

**Primary Dependencies**: `yjs` (`^13.6.20`) — browser-safe, the CRDT runtime behind the adapter
(`src/yjs-adapter.ts`). `@novaflow/database` (`workspace:*`) and `pg` — Node-only, reachable ONLY via
`PgOpLogStore` (`src/pg-op-log.ts`), which the browser entry deliberately excludes. `@novaflow/shared-kernel`
(`workspace:*`). Build tool: `tsup` (ESM, `dts`, `clean`, `sourcemap`). Test runner: Vitest.

**Storage**: None added. The engine is storage-agnostic: `CrdtService` depends on the `OpLogStore` port
(`src/op-log.ts`). The server uses the Postgres-backed `PgOpLogStore` (default entry); browser consumers
inject their own store (e.g. in-memory in tests, network-backed in 026). This feature reads/writes no DB.

**Testing**: Vitest. The named `invariants`-project test `packages/crdt/src/browser.invariant.test.ts`
(`INVARIANT BROWSER-SAFE`): (1) asserts `PgOpLogStore` is `undefined` on the browser namespace; (2) builds
a `CrdtService` over a hand-rolled `MemoryOpLogStore`, commits two clients' offline Yjs updates, loads
twice, and asserts the reconstructed text contains both edits, `load == load`, and `throughSeq === 2`. The
existing engine `unit`/`integration` suites (`crdt-service.integration.test.ts`, `reconstruct.invariant.test.ts`,
`convergence.invariant.test.ts`, `op-log.unit.test.ts`, `scalar.unit.test.ts`) continue to cover the shared
engine logic that the browser entry re-exports.

**Target Platform**: The package is platform-neutral; the browser entry's purpose is to be safe for the
modern-browser web SPA (Vite) and bare React Native bundles. The default entry remains the Node sync-server
surface.

**Project Type**: Shared library package (`packages/crdt`) within the NovaFlow pnpm + Turborepo monorepo,
consumed by `apps/sync-server` (default entry) and `apps/web` / mobile (browser entry).

**Performance Goals**: None specific to this packaging slice. Reconstruction performance is inherited from
the existing `CrdtService` load path (latest snapshot + ops-since); this feature adds no overhead.

**Constraints**: The browser entry MUST NOT pull a Node-only dependency into the bundle (no `pg` /
`@novaflow/database`) — guaranteed by excluding `PgOpLogStore`. The browser surface MUST be a strict subset
of the default surface re-exported from the SAME modules (no forked engine). `load == load` determinism and
two-client offline-op convergence MUST hold for the browser entry, not merely be assumed from the server.

**Scale/Scope**: Tiny surface — 4 files (1 new entry module, 1 new invariant test, `package.json` export
map, `tsup` entry list). No new package, no migration, no engine change.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **IV. CRDT correctness** — PASS. The browser entry re-exports the same Yjs-ops adapter and the same
  scalar LWW register (Lamport ts, server-seq tiebreak, client-id final tiebreak in `src/scalar.ts`) as the
  default entry, from the same modules — so merges remain deterministic and order-independent on the
  client. Collaborative edits stay binary Yjs `Update`s captured via `captureUpdate`; clients never invent
  ops by hand. The named **BROWSER-SAFE** invariant proves two clients' offline ops reconstruct to the
  union deterministically (`load == load`) through the browser entry. (`packages/crdt/src/browser.ts`,
  `packages/crdt/src/browser.invariant.test.ts`.)
- **X. Clean / hexagonal architecture** — PASS. The engine has no infrastructure dependency in its core:
  `CrdtService` depends on the `OpLogStore` port, not on Postgres; the only infrastructure adapter,
  `PgOpLogStore`, is isolated in its own module and is the single symbol the browser entry omits. Logic
  lives in the framework-agnostic `@novaflow/crdt` package and is reused unchanged by web and mobile via the
  browser entry — exactly the "shared core, thin shells" mandate (new client CRDT logic is NOT duplicated
  per platform). Strict TypeScript; the re-exports are typed (`tsup` `dts` emits `dist/browser.d.ts`).
- **Frontend constitution Art. 5 (browser-safe shared core)** — PASS (the article the commit cites). The
  shared CRDT engine is made importable by browser/RN bundles without dragging a Node-only dependency in:
  `@novaflow/crdt/browser` is the full engine minus `PgOpLogStore`, and the **BROWSER-SAFE** invariant
  asserts the pg-bound symbol is absent from the browser namespace.

Not touched by this feature (no gate impact): I Graph integrity, II Multi-tenancy, III Authorization,
V Temporal/append-only, VI Idempotency, VII Sandbox/egress, VIII Privacy/E2EE, IX API/error discipline.
This feature adds no graph mutation, no workspace-scoped query, no protected action, no
history/append-only path, no idempotent write, no untrusted code, no E2EE-sensitive data, and no HTTP
route — it is purely an additional, typed package entry over already-built, already-gated engine modules.

**Named safety-invariant test**: this feature DOES ship its own invariant test —
`packages/crdt/src/browser.invariant.test.ts` (`describe('INVARIANT BROWSER-SAFE')`). It runs in the Vitest
`invariants` project alongside the package's existing `reconstruct.invariant.test.ts` and
`convergence.invariant.test.ts`, which guard the shared engine the browser entry re-exports.

## Project Structure

### Documentation (this feature)

```text
specs/025-crdt-browser/
├── spec.md              # Feature spec (this backfill)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, no new
HTTP contract — the engine surface already exists; this feature only re-exports a subset of it.)

### Source Code (repository root) — real monorepo paths

```text
packages/crdt/
├── package.json                          # EDIT: add exports["./browser"] →
│                                         #   import ./dist/browser.js, types ./dist/browser.d.ts
├── tsup.config.ts                        # EDIT: entry ['src/index.ts', 'src/browser.ts'] (2nd entry)
└── src/
    ├── browser.ts                        # NEW: browser-safe entry — re-exports CrdtService, op-log
    │                                     #   model + boundLocalLog, scalar LWW, Yjs adapter;
    │                                     #   EXCLUDES PgOpLogStore (the only pg-bound symbol)
    ├── browser.invariant.test.ts         # NEW: NAMED INVARIANT 'BROWSER-SAFE' — PgOpLogStore absent +
    │                                     #   deterministic 2-client offline-op reconstruction
    ├── index.ts                          # REUSE: default entry — exports the SAME surface PLUS
    │                                     #   PgOpLogStore (server entry; unchanged)
    ├── crdt-service.ts                   # REUSE: CrdtService (load = snapshot + ops-since) — unchanged
    ├── op-log.ts                         # REUSE: OpLogStore/StoredOp/Snapshot/AppendOpInput,
    │                                     #   boundLocalLog — unchanged
    ├── scalar.ts                         # REUSE: compareScalar/resolveScalar/ScalarWrite — unchanged
    ├── yjs-adapter.ts                    # REUSE: createDoc/captureUpdate/applyUpdate/text/list/map/
    │                                     #   encodeState/encodeStateVector/diffUpdate/mergeUpdates — unchanged
    └── pg-op-log.ts                      # REUSE: PgOpLogStore (imports pg via @novaflow/database) —
                                          #   the symbol the browser entry DELIBERATELY excludes; unchanged
```

Downstream consumer enabled by this feature (out of scope here, listed for context):
`apps/web/src/lib/doc-sync.ts` imports `@novaflow/crdt/browser` for the web doc editor (feature 026).

**Structure Decision**: A second subpath entry on the existing `@novaflow/crdt` package — NOT a new
package and NOT a fork of the engine. The browser entry (`src/browser.ts`) re-exports from the same source
modules as `src/index.ts`, omitting only `PgOpLogStore`. `package.json` declares the `./browser` export and
`tsup` builds it as a second entry, so the subpath is a real, typed, resolvable artifact. Everything else is
reuse, in line with Principle X (shared core, thin shells) and Frontend Art. 5 (browser-safe shared core).

## Complexity Tracking

No constitutional deviations. This feature adds a curated re-export entry and two config lines over
already-built engine modules; it introduces no new package, no migration, no new dependency, and no new
architectural pattern. The browser surface is a strict subset of the existing default surface.
Complexity Tracking is therefore not applicable.
