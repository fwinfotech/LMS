# Feature Specification: Browser-safe `@novaflow/crdt/browser` subpath

**Feature Branch**: `025-crdt-browser`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Browser-safe `@novaflow/crdt/browser` subpath — expose a second package entry that ships the full CRDT engine (Yjs adapter, scalar LWW, op-log model, bounded local log, `CrdtService`) to web/RN bundles WITHOUT pulling in the only Node-bound symbol, `PgOpLogStore` (and its `pg`/`@novaflow/database` dependency). Frontend constitution Art. 5. Unblocks the web doc editor (026)."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's CRDT engine lives in one package, `@novaflow/crdt`. Its default entry exports both the
  pure, runtime-agnostic engine (Yjs adapter + scalar LWW + op-log model + CrdtService) AND
  `PgOpLogStore`, which imports `pg` via `@novaflow/database`. A browser/RN bundle that imports the
  default entry therefore drags a Node-only Postgres driver into the bundle. This feature adds a second
  subpath entry — `@novaflow/crdt/browser` — that re-exports everything EXCEPT `PgOpLogStore`, so client
  code gets the whole engine with no Node-only dependency reaching the bundle. The server keeps using the
  default entry with `PgOpLogStore`. This is the dependency unblock for the web doc editor (026).
-->

### User Story 1 - Use the CRDT engine in a browser/RN bundle without Node-only deps (Priority: P1)

A web (React 19 + Vite) or React Native client needs the full collaborative-document engine — create a
doc, capture and apply binary Yjs updates, reconstruct a doc from the op log via `CrdtService`, resolve
scalar LWW writes — but it runs in a browser/RN bundle that cannot include `pg` or `@novaflow/database`.
Today the only entry is the default `@novaflow/crdt` (`index.ts`), which re-exports `PgOpLogStore`, so
importing the engine on the client pulls a Node-only Postgres driver into the bundle. This story adds a
browser-safe subpath the client can import to get the same engine surface, minus the one pg-bound symbol.

**Why this priority**: This is the smallest change with the largest unlock. It is a hard dependency of the
web doc editor (026): the editor must run `CrdtService` against an in-memory / network-backed
`OpLogStore` in the browser, and it cannot import an entry that references `pg`. Without this subpath the
client either cannot import the engine at all or duplicates the engine code per platform (violating the
shared-core principle). It is the precondition for every browser-side CRDT consumer.

**Independent Test**: Import `@novaflow/crdt/browser`, build a `CrdtService` over an in-memory
`OpLogStore`, commit two clients' offline ops, load the doc twice, and confirm the reconstructed text is
the union of both edits and identical across loads — while asserting the module namespace exposes NO
`PgOpLogStore`. Delivers value on its own: any client bundle can now use the engine without a Node dep.

**Acceptance Scenarios**:

1. **Given** a client imports `@novaflow/crdt/browser`, **When** it accesses the module namespace,
   **Then** `CrdtService`, `createDoc`, `captureUpdate`, `applyUpdate`, `text`/`list`/`map`,
   `encodeState`/`encodeStateVector`/`diffUpdate`/`mergeUpdates`, `compareScalar`/`resolveScalar`,
   `boundLocalLog`, and the `OpLogStore`/`StoredOp`/`Snapshot`/`AppendOpInput` types are all present.
2. **Given** the same import, **When** it looks up `PgOpLogStore` on the browser namespace, **Then** the
   symbol is `undefined` — the only pg-bound export of the default entry is absent from the browser entry.
3. **Given** two clients editing the same document independently while offline (each producing a binary
   Yjs update), **When** both updates are committed to a `CrdtService` over an in-memory `OpLogStore` and
   the doc is loaded, **Then** the reconstructed text contains both edits (the union of the two clients).
4. **Given** the same committed ops, **When** the doc is loaded twice, **Then** both loads produce
   byte-identical document content (`load == load`) and the same `throughSeq` — reconstruction is
   deterministic, exactly as on the server entry.
5. **Given** a `CrdtService` constructed over a caller-injected `OpLogStore`, **When** it commits and
   loads, **Then** it works against ANY conforming store implementation, with no dependency on a Postgres
   pool — the same `CrdtService` class the server uses, just supplied a different store.

---

### User Story 2 - Ship the browser entry as a real, typed, buildable package subpath (Priority: P2)

A consumer (the web app, the mobile app) resolves `@novaflow/crdt/browser` through the package manager and
the bundler. For that to work the package must declare the `./browser` export with both its compiled
`import` target and its `.d.ts` types, and the build must actually emit `dist/browser.js` +
`dist/browser.d.ts` as a second entry alongside the existing default entry. This story makes the subpath a
first-class, typed, independently built artifact rather than a source file that only happens to exist.

**Why this priority**: P2 because Story 1 defines the surface; this story is what makes that surface
resolvable and type-checked by real consumers. Without the `package.json` export map entry and the second
`tsup` entry, importing `@novaflow/crdt/browser` would fail to resolve or would have no types. It is a
thin packaging slice but a required one for the unblock to be real.

**Independent Test**: Run the package build and confirm `dist/browser.js` and `dist/browser.d.ts` are
emitted; resolve `@novaflow/crdt/browser` from a consumer and confirm both the runtime import and the
TypeScript types resolve to the browser entry, not the default one.

**Acceptance Scenarios**:

1. **Given** `packages/crdt/package.json`, **When** a consumer resolves `@novaflow/crdt/browser`, **Then**
   the `exports["./browser"]` map directs `import` to `./dist/browser.js` and `types` to
   `./dist/browser.d.ts`, while the default `.` entry continues to resolve to `./dist/index.js`.
2. **Given** the package builds via `tsup`, **When** `pnpm build` runs, **Then** both `src/index.ts` and
   `src/browser.ts` are compiled as entries, emitting `dist/index.{js,d.ts}` and `dist/browser.{js,d.ts}`.
3. **Given** the browser entry, **When** it is type-checked, **Then** every symbol it re-exports resolves
   to the same underlying modules (`crdt-service`, `op-log`, `scalar`, `yjs-adapter`) as the default entry
   — the browser surface is a strict subset of the default surface, never a divergent copy.

---

### Edge Cases

- **A new pg-bound symbol is added to the default entry** but not to `browser.ts`: the browser entry is a
  hand-curated re-export list, so a future Node-only export does not silently leak to the browser — but a
  new *safe* symbol must be added to `browser.ts` deliberately or it will be missing from the browser
  surface. The invariant test asserts the specific leak that matters (`PgOpLogStore` absent).
- **Consumer imports the default entry by mistake** (`@novaflow/crdt` instead of `.../browser`) in a
  browser bundle: that path still references `PgOpLogStore`/`pg` and will drag the Node dep into the
  bundle — the browser-safety guarantee holds only for the `./browser` subpath, by construction.
- **Yjs reconstruction order**: ops are applied in op-log order on load; Yjs merges are commutative, so
  the reconstructed document is the same regardless of which client's op arrived first — proven for the
  browser entry, not just assumed from the server entry.
- **Empty op log on a fresh doc**: loading a doc with no committed ops returns an empty doc and
  `throughSeq` of 0 (the snapshot-or-zero base), never throws — the same load contract as the server.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The `@novaflow/crdt` package MUST expose a second entry, `@novaflow/crdt/browser`
  (`packages/crdt/src/browser.ts`), intended for browser and React Native bundles.
- **FR-002**: The browser entry MUST re-export the full runtime-agnostic CRDT surface of the default
  entry: `CrdtService` (+ `CrdtServiceDeps`, `LoadedDoc`); the op-log model `OpLogStore`, `StoredOp`,
  `Snapshot`, `AppendOpInput` and `boundLocalLog`; the scalar LWW `compareScalar`, `resolveScalar`,
  `ScalarWrite`; and the Yjs adapter `createDoc`, `applyUpdate`, `captureUpdate`, `encodeState`,
  `encodeStateVector`, `diffUpdate`, `mergeUpdates`, `text`, `list`, `map`, `CrdtDoc`, `Update`.
- **FR-003**: The browser entry MUST NOT export `PgOpLogStore` — the only symbol of the default entry
  that imports `pg` via `@novaflow/database`. Accessing `PgOpLogStore` on the browser namespace MUST be
  `undefined`.
- **FR-004**: The browser entry MUST re-export from the SAME underlying source modules as the default
  entry (`./crdt-service`, `./op-log`, `./scalar`, `./yjs-adapter`); it MUST NOT duplicate or fork the
  engine logic. The browser surface is a strict subset of the default surface minus `PgOpLogStore`.
- **FR-005**: `CrdtService` reached through the browser entry MUST reconstruct a document from the op log
  identically to the server entry: load applies the latest snapshot (if any) then ops-since, and two loads
  of the same committed state MUST produce byte-identical content and the same `throughSeq` (deterministic
  reconstruction).
- **FR-006**: `CrdtService` reached through the browser entry MUST work against any caller-injected
  `OpLogStore` implementation (e.g. an in-memory store), with no dependency on a Postgres pool.
- **FR-007**: `packages/crdt/package.json` MUST declare the `./browser` subpath in its `exports` map,
  pointing `import` to `./dist/browser.js` and `types` to `./dist/browser.d.ts`, while leaving the
  existing default `.` entry unchanged.
- **FR-008**: The package build (`tsup`) MUST compile `src/browser.ts` as a second entry alongside
  `src/index.ts`, emitting `dist/browser.js` and `dist/browser.d.ts` (ESM, with types).
- **FR-009**: The browser-safety property MUST be guarded by a named safety-invariant test
  (`packages/crdt/src/browser.invariant.test.ts`, `INVARIANT BROWSER-SAFE`) that asserts both the absence
  of `PgOpLogStore` on the browser namespace and deterministic two-client offline-op reconstruction.

### Key Entities *(include if feature involves data)*

- **Browser entry** (`@novaflow/crdt/browser`): the second package subpath. A re-export module that
  surfaces the runtime-agnostic CRDT engine for client bundles. Holds no logic of its own.
- **`CrdtService`**: loads, commits, and snapshots collaborative documents over an injected `OpLogStore`.
  Runtime-agnostic; exported by both entries. Load = latest snapshot + ops-since (deterministic).
- **`OpLogStore`** (port): the append/list/snapshot interface `CrdtService` depends on. The browser entry
  exports the interface and types but NOT the pg implementation; the client supplies its own store.
- **`PgOpLogStore`**: the Postgres-backed `OpLogStore` (imports `pg` via `@novaflow/database`). The single
  symbol DELIBERATELY excluded from the browser entry — exported only by the default `.` entry.
- **Yjs adapter / scalar LWW / bounded local log**: the pure engine pieces (`createDoc`, `captureUpdate`,
  `applyUpdate`, `text`/`list`/`map`, `resolveScalar`, `boundLocalLog`, …) re-exported unchanged to both
  entries.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A browser/RN bundle importing `@novaflow/crdt/browser` includes the full CRDT engine and
  ZERO references to `pg` / `@novaflow/database`: `PgOpLogStore` is `undefined` on the browser namespace
  in 100% of cases (invariant-proven).
- **SC-002**: The browser entry exposes 100% of the runtime-agnostic surface of the default entry — every
  symbol the default entry exports except the single `PgOpLogStore`.
- **SC-003**: Two clients' independent offline edits, committed and loaded through the browser entry,
  reconstruct to the union of both edits in 100% of cases, with `load == load` byte-identical determinism.
- **SC-004**: `@novaflow/crdt/browser` resolves (runtime + types) from a real consumer (the web app, the
  mobile app) with no resolution or type errors after `pnpm build`.
- **SC-005**: The default `.` entry and the server's use of `PgOpLogStore` are unchanged — adding the
  browser entry causes zero regression to existing server-side CRDT behavior or the existing gate.

## Assumptions

- The browser-safety boundary is defined by a single symbol: `PgOpLogStore` is the ONLY export of the
  default entry that pulls in a Node-only dependency (`pg` via `@novaflow/database`). Everything else the
  default entry exports is already runtime-agnostic and safe for the browser. The browser entry is
  therefore the default surface minus exactly that one symbol.
- The browser entry is a hand-curated re-export list (not a programmatic re-export with an omission),
  matching the explicit, reviewable house style; keeping it in sync with the default entry's safe surface
  is a maintenance responsibility, guarded for the load-bearing case by the named invariant test.
- Clients supply their own `OpLogStore` (in-memory for tests/local, network-backed for sync); the package
  provides the engine and the port, not a browser persistence adapter — that lives in the consumer (026+).
- `yjs` is browser-safe and remains a runtime dependency of the package for both entries; only
  `@novaflow/database`/`pg` is the Node-only concern, and it is reachable only via `PgOpLogStore`.
- No change to the op-log model, scalar LWW, Yjs adapter, or `CrdtService` semantics is made by this
  feature; it is purely an additional packaging entry. Behavior parity with the default entry is intended.
- Safety invariant guarding this feature: **BROWSER-SAFE** — the browser entry reconstructs a doc from two
  clients' offline ops deterministically (`load == load`) and does NOT expose `PgOpLogStore`, proven by a
  named invariant test (Frontend constitution Art. 5; CRDT correctness, Principle IV).
