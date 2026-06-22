# Tasks: Browser-safe `@novaflow/crdt/browser` subpath

**Feature Branch**: `025-crdt-browser`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below is complete; this file documents the work
that WAS performed for the already-merged feature.

**Input**: Design documents from `/specs/025-crdt-browser/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test. This feature ships
its own: `packages/crdt/src/browser.invariant.test.ts` (`INVARIANT BROWSER-SAFE`), proving the browser entry
exposes NO `PgOpLogStore` and reconstructs a doc from two clients' offline ops deterministically
(`load == load`). It runs in the Vitest `invariants` project. (Frontend constitution Art. 5; Principle IV.)

**Organization**: Tasks are grouped by user story. US1 (the browser-safe engine surface) is the MVP and the
hard dependency of the web doc editor (026). US2 (package export map + build entry) makes that surface a
real, typed, resolvable artifact.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the engine modules the browser entry will re-export already exist and are gate-green
before adding the new entry. No new package, no new dependency is introduced by this feature.

- [x] T001 Verify the baseline gate is green for `packages/crdt` before changes: `pnpm turbo run typecheck
  lint build` and the Vitest `unit` + `integration` + `invariants` projects, confirming the existing CRDT
  engine (`crdt-service.ts`, `op-log.ts`, `scalar.ts`, `yjs-adapter.ts`, `pg-op-log.ts`) passes.
- [x] T002 [P] Read and confirm the default-entry surface in `packages/crdt/src/index.ts` (no edits): note
  that it is the only place exporting `PgOpLogStore`, and that every OTHER symbol it exports
  (`CrdtService`/`CrdtServiceDeps`/`LoadedDoc`, the op-log model + `boundLocalLog`, scalar LWW, the Yjs
  adapter) is runtime-agnostic and browser-safe — establishing the exact subset the browser entry must mirror.
- [x] T003 [P] Confirm `PgOpLogStore` (`packages/crdt/src/pg-op-log.ts`) is the SOLE pg-bound symbol — it
  imports `Pool` from `@novaflow/database` (which pulls `pg`); no other engine module imports a Node-only
  dependency. This fixes the browser-safety boundary at exactly one excluded symbol.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: There is no cross-cutting foundation beyond the existing engine modules — `CrdtService`, the
op-log model, scalar LWW, and the Yjs adapter already exist (features 010/011) and are reused unchanged. No
foundational task is required before the user stories; this phase is intentionally empty for this feature.

(No foundational work: the browser entry composes only already-built, already-gated modules.)

---

## Phase 3: User Story 1 - Browser-safe engine surface (Priority: P1) 🎯 MVP

**Goal**: Provide a `@novaflow/crdt/browser` module that re-exports the full runtime-agnostic engine
(`CrdtService`, op-log model + `boundLocalLog`, scalar LWW, Yjs adapter) from the SAME underlying modules as
the default entry while excluding `PgOpLogStore`, so browser/RN bundles get the engine without `pg`.

**Independent Test**: Import `@novaflow/crdt/browser`, build a `CrdtService` over an in-memory `OpLogStore`,
commit two clients' offline ops, load the doc twice, and confirm the reconstructed text is the union of both
edits and identical across loads — while asserting `PgOpLogStore` is `undefined` on the browser namespace.

### Tests for User Story 1 ⚠️ (the named safety invariant)

- [x] T004 [US1] **NAMED SAFETY INVARIANT** — "BROWSER-SAFE": create
  `packages/crdt/src/browser.invariant.test.ts` (`describe('INVARIANT BROWSER-SAFE')`) with two cases:
  (a) `expect((browser as Record<string, unknown>)['PgOpLogStore']).toBeUndefined()` — the pg-bound symbol
  is absent from the browser namespace (FR-003, SC-001); (b) build a `CrdtService` over a hand-rolled
  `MemoryOpLogStore implements OpLogStore`, capture two clients' offline Yjs updates via `captureUpdate`,
  `commit` both, `load` twice, and assert the text contains both edits, `load == load` (byte-identical), and
  `throughSeq === 2` — deterministic two-client reconstruction through the browser entry (FR-005, FR-006,
  SC-003). Import EVERYTHING the test uses from `./browser` (not `./index`) so the test exercises the real
  browser surface. (Frontend Art. 5; Principle IV.)

### Implementation for User Story 1

- [x] T005 [US1] Create `packages/crdt/src/browser.ts` — the browser-safe entry. Re-export from the SAME
  modules as the default entry (FR-004): `CrdtService`, `CrdtServiceDeps`, `LoadedDoc` from `./crdt-service`;
  `AppendOpInput`, `boundLocalLog`, `OpLogStore`, `Snapshot`, `StoredOp` from `./op-log`; `compareScalar`,
  `resolveScalar`, `ScalarWrite` from `./scalar`; `applyUpdate`, `captureUpdate`, `CrdtDoc`, `createDoc`,
  `diffUpdate`, `encodeState`, `encodeStateVector`, `list`, `map`, `mergeUpdates`, `text`, `Update` from
  `./yjs-adapter`. DELIBERATELY omit `PgOpLogStore` (the only `./pg-op-log` export) — it is the single
  pg-bound symbol (FR-001, FR-002, FR-003). Add a module doc comment stating the browser-safety contract.
- [x] T006 [US1] Run the named invariant (T004) green and confirm the package gate (`typecheck lint build` +
  Vitest unit/integration/invariants) stays green with the new entry present. (SC-005: no regression.)

**Checkpoint**: `@novaflow/crdt/browser` source exists, exposes the full engine minus `PgOpLogStore`, and is
invariant-proven browser-safe and deterministic — the MVP surface the web doc editor (026) imports.

---

## Phase 4: User Story 2 - Real, typed, buildable package subpath (Priority: P2)

**Goal**: Make `@novaflow/crdt/browser` resolvable (runtime + types) by real consumers — declare the
`./browser` export in `package.json` and build it as a second `tsup` entry, emitting
`dist/browser.{js,d.ts}` alongside the default `dist/index.{js,d.ts}`.

**Independent Test**: Run `pnpm build` and confirm `dist/browser.js` + `dist/browser.d.ts` are emitted;
resolve `@novaflow/crdt/browser` from a consumer and confirm both the import and the types resolve to the
browser entry, not the default one.

### Implementation for User Story 2

- [x] T007 [US2] Edit `packages/crdt/package.json`: add `exports["./browser"]` mapping `types` →
  `./dist/browser.d.ts` and `import` → `./dist/browser.js`, leaving the existing default `.` entry
  (`./dist/index.js` / `./dist/index.d.ts`), `main`, and `types` unchanged. (FR-007, SC-004.)
- [x] T008 [US2] Edit `packages/crdt/tsup.config.ts`: extend `entry` from `['src/index.ts']` to
  `['src/index.ts', 'src/browser.ts']` so the build compiles the browser entry as a second ESM entry with
  types (`dts: true`), emitting `dist/browser.js` and `dist/browser.d.ts`. (FR-008.)
- [x] T009 [US2] Build the package (`pnpm build`) and confirm `dist/browser.js`, `dist/browser.js.map`, and
  `dist/browser.d.ts` are emitted alongside the default-entry artifacts; confirm the browser `.d.ts` types
  resolve to the same underlying engine types (strict subset of the default surface). (FR-008, SC-002, SC-004.)

**Checkpoint**: The `./browser` subpath is a first-class, typed, resolvable artifact. A consumer (the web app
— `apps/web/src/lib/doc-sync.ts`, feature 026) can import `@novaflow/crdt/browser` for both runtime and types.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and parity confirmation across the two stories.

- [x] T010 [P] Confirm the browser surface is a strict subset of the default surface: every symbol exported
  by `src/browser.ts` is also exported by `src/index.ts`, and the ONLY difference is `PgOpLogStore` (absent
  from browser). (FR-004, SC-002.)
- [x] T011 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects, confirming the `BROWSER-SAFE` invariant passes and the default
  entry / server `PgOpLogStore` usage is unregressed. (Recorded at merge: 54 tasks, 152 unit/integration,
  78 invariants — full gate green.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Empty — the engine modules already exist and are reused unchanged.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Setup only (needs the existing engine modules). The named
  invariant (T004) is authored against the new entry; the entry (T005) makes it pass.
- **User Story 2 (Phase 4, P2)**: Depends on US1 — the export map and `tsup` entry point at `src/browser.ts`,
  which must exist first. T007 and T008 then make it resolvable and built.
- **Polish (Phase 5)**: Depends on both stories complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Setup. The source surface and its invariant. The hard prerequisite of the
  web doc editor (026) and of US2 (which packages it).
- **US2 (P2)**: After US1 — packages and builds the entry US1 created.

### Within Each User Story

- US1: the named invariant test (T004) is authored against `./browser`; the entry module (T005) makes it
  pass; verify green (T006).
- US2: the `package.json` export (T007) and the `tsup` entry (T008) are independent edits to different files;
  the build verification (T009) follows both.

### Parallel Opportunities

- **Setup**: T002 (read `index.ts`) and T003 (confirm `pg-op-log.ts` is the sole pg-bound symbol) touch
  different files — run in parallel ([P]).
- **US2**: T007 (`package.json`) and T008 (`tsup.config.ts`) are different files — run in parallel ([P]);
  T009 follows.
- **Polish**: T010 (subset-parity check) is independent of the gate run T011.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 3 US1.
2. STOP and VALIDATE: `@novaflow/crdt/browser` exposes the full engine minus `PgOpLogStore`; the
   `BROWSER-SAFE` invariant passes (pg-bound symbol absent + deterministic 2-client reconstruction).
3. The browser-safe engine surface exists — the unblock for the web doc editor (026).

### Incremental Delivery

1. Setup → engine modules confirmed.
2. US1 → browser entry + named invariant → the surface exists and is proven safe.
3. US2 → export map + build entry → the subpath is resolvable and typed for real consumers.

### Named Safety Invariant

**BROWSER-SAFE** — `packages/crdt/src/browser.invariant.test.ts` (`describe('INVARIANT BROWSER-SAFE')`):
(1) the browser namespace exposes NO `PgOpLogStore`; (2) `CrdtService` over an in-memory `OpLogStore`
reconstructs a doc from two clients' offline ops deterministically (`load == load`, `throughSeq === 2`).
(Frontend constitution Art. 5; Principle IV CRDT correctness.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO new dependency, and NO new engine logic — it adds a
  curated re-export entry and two config lines over already-built modules.
- The browser entry re-exports from the SAME source modules as the default entry; it is a strict subset of
  the default surface minus exactly `PgOpLogStore`.
- The default `.` entry and the server's `PgOpLogStore` usage are untouched.
- Recorded as-built at merge (commit `969a455`): 4 files changed (+109 / -1) — `src/browser.ts`,
  `src/browser.invariant.test.ts`, `package.json`, `tsup.config.ts`; 2 invariant cases; full gate green.
