# Tasks: CRDT Core — Yjs adapter, op-log, snapshots, scalar LWW

**Feature Branch**: `006-crdt-core`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). Every task below was performed and merged in commit
`b9c442b`; checkboxes are marked complete to reflect the shipped state.

**Input**: Design documents from `/specs/006-crdt-core/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates a named safety-invariant test plus unit/integration coverage
(Vitest projects `unit` / `integration` / `invariants`). This feature ships **two** named safety invariants:
**CONVERGENCE** (Art. IV) and **RECONSTRUCT** (Art. V). DB-backed suites skip cleanly when
`TEST_DATABASE_URL` is unset (`describe.skipIf(!hasTestDb)`).

**Organization**: Tasks are grouped by user story so each slice is independently implementable and testable.
US1 (Yjs adapter + convergence) is the in-memory MVP. US2 (op-log + snapshots + load) layers durable
persistence and the reconstruct invariant on top. US3 (scalar LWW) is parallel and independent.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2, US3).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffold)

**Purpose**: Stand up the new `@novaflow/crdt` leaf package on the locked stack. No new database migration —
the `crdt_ops` / `crdt_snapshots` tables and the append-only trigger are owned by the database-foundation
feature and consumed here.

- [x] T001 Create `packages/crdt/package.json` for `@novaflow/crdt` (private, ESM): dependencies
  `yjs@^13.6.20`, `@novaflow/database` (`workspace:*`), `@novaflow/shared-kernel` (`workspace:*`); scripts
  `typecheck` / `lint` / `build` (tsup). Record the `yjs` add in `pnpm-lock.yaml`.
- [x] T002 [P] Create `packages/crdt/tsconfig.json` extending `../../tsconfig.base.json` with
  `types: ["node"]` and `include: ["src"]`.
- [x] T003 [P] Create `packages/crdt/tsup.config.ts` — ESM-only, `dts`, `sourcemap`, `clean`,
  `target: node20`, entry `src/index.ts`.
- [x] T004 Confirm the consumed persistence exists (no edits): the append-only `crdt_ops` and
  `crdt_snapshots` tables, their indexes, and the `crdt_ops_append_only` UPDATE/DELETE trigger in
  `packages/database/src/migrations.ts`, plus the `@novaflow/database/testing` harness
  (`createTestPool` / `applyMigrations` / `resetDatabase` / `hasTestDb`).

---

## Phase 2: Foundational (Swappable Adapter — Blocking Prerequisite)

**Purpose**: The Yjs adapter is the single seam through which all collaborative content flows; the op log,
the service, and both DB-backed suites depend on it. No user-story work proceeds until the adapter and the
public barrel exist.

**⚠️ CRITICAL**: `captureUpdate` / `applyUpdate` / `encodeState` are the primitives every later phase builds
on. Yjs MUST be reachable only through this file so it stays swappable (Art. IV, PRD §3).

- [x] T005 Implement `packages/crdt/src/yjs-adapter.ts`: `Update = Uint8Array`, `CrdtDoc = Y.Doc`;
  `createDoc`, `applyUpdate`, `encodeState` (full doc as one update — snapshots), `encodeStateVector`,
  `mergeUpdates`, `diffUpdate` (delta for a peer at a state vector). Implement `captureUpdate(doc, mutate)`
  to run the mutation inside one `Y.transact`, capture the single emitted binary update, and detach its
  update listener in `finally` (no leaked listeners). Expose `text` / `list` / `map` named-collection
  accessors. (FR-001, FR-002, FR-003; Art. IV.)
- [x] T006 Create the public barrel `packages/crdt/src/index.ts` re-exporting the adapter surface (and, as
  later phases land, the op-log port, `PgOpLogStore`, `CrdtService`, and the scalar register) so consumers
  import from one entrypoint. (FR-016.)

**Checkpoint**: The swappable Yjs adapter compiles and is exported. Convergence and the durable layers can
now be built.

---

## Phase 3: User Story 1 - Concurrent offline edits converge with no lost/duplicated data (Priority: P1) 🎯 MVP

**Goal**: Prove the core CRDT promise in memory: two replicas making concurrent offline edits to the same
collaborative content converge to identical state with nothing lost or duplicated, independent of apply
order — and that mutations are captured as single binary updates, never hand-written.

**Independent Test**: Seed a checklist doc, fork into A and B, append a different item on each offline,
exchange the two updates in opposite orders, and assert both hold the union in identical order; repeat with
two concurrent text inserts and assert byte-identical convergence containing every run.

### Tests for User Story 1 ⚠️ (named safety invariant)

- [x] T007 [US1] **NAMED SAFETY INVARIANT — CONVERGENCE (Art. IV)**: author
  `packages/crdt/src/convergence.invariant.test.ts`. Case 1: two offline checklist (`list`) edits exchanged
  in opposite orders converge to the union `{milk, eggs, bread}` (nothing lost) with A's list equal to B's
  (converged identically). Case 2: two offline `text` edits (append at end + prepend at start) exchanged in
  opposite orders converge to the same string still containing `hello ` and `world` and starting with
  `>> ` (no character lost or duplicated). In-memory only — no database. (FR-004, SC-001.)

### Implementation for User Story 1

- [x] T008 [US1] (Delivered by T005.) The convergence property is a behavior of the adapter primitives
  (`captureUpdate` + `applyUpdate` over Yjs `list`/`text`); no additional production code beyond the adapter
  is required for US1. Confirm `convergence.invariant.test.ts` passes against `yjs-adapter.ts`.

**Checkpoint**: CONVERGENCE invariant green. Collaborative content provably merges with no loss/dup,
order-independent — the in-memory MVP.

---

## Phase 4: User Story 2 - Fast load with snapshots while full history is preserved (Priority: P1)

**Goal**: Persist ops to the append-only log, load a doc from latest snapshot + ops-since (fast load /
compaction on the load path), take periodic/explicit snapshots that NEVER delete server ops, and prove the
loaded state equals a full replay equals the live doc with full history intact (time-travel).

**Independent Test**: Append 10 ops, snapshot at v10, append 5 more, load; assert loaded == full replay ==
live with 15 items. Separately, append 6 ops, snapshot, assert `listOps` still returns 6 (append-only).

### Tests for User Story 2 ⚠️ (named safety invariant + integration + unit)

- [x] T009 [US2] **NAMED SAFETY INVARIANT — RECONSTRUCT (Art. V)**: author
  `packages/crdt/src/reconstruct.invariant.test.ts` (DB-backed, `describe.skipIf(!hasTestDb)`). Case 1:
  append 10 ops, `service.snapshot` (assert `version === 10`), append 5 more, then `service.load`; assert
  the loaded array equals a from-scratch full replay of all 15 ops via `store.listOps(0)` AND equals the
  live doc, length 15. Case 2: append 6 ops, snapshot, assert `store.listOps(0)` still returns 6 ops
  (append-only, time-travel history intact). (FR-010, FR-011, FR-013, SC-002, SC-003, SC-005.)
- [x] T010 [P] [US2] Author `packages/crdt/src/crdt-service.integration.test.ts` (DB-backed): `commit` two
  ops then `load` reproduces the merged doc (`'ab'`); `snapshotEvery: 3` triggers an automatic snapshot at
  `version 3`. (FR-012.)
- [x] T011 [P] [US2] Author `packages/crdt/src/op-log.unit.test.ts` for `boundLocalLog`: keeps only the
  most-recent `maxOps`; drops ops at or before `keepAfterSeq`. (FR-015.)

### Implementation for User Story 2

- [x] T012 [US2] Implement `packages/crdt/src/op-log.ts`: the `OpLogStore` port
  (`append` / `listOps(sinceSeq)` / `latestSnapshot` / `saveSnapshot`); `StoredOp` (`serverSeq`, `docId`,
  binary `op`, `lamport`, `clientId`, ISO `created`), `Snapshot` (`docId`, `version`, `state`), and
  `AppendOpInput` (`workspaceId`, `docId`, `op`, `clientId`) types; and the pure `boundLocalLog(ops, maxOps,
  keepAfterSeq)` for client bounded history (server log untouched). (FR-005, FR-007, FR-015.)
- [x] T013 [US2] Implement `packages/crdt/src/pg-op-log.ts` (`PgOpLogStore implements OpLogStore` over a
  `pg` `Pool`): `append` INSERTs into `crdt_ops` assigning `server_seq` and a per-doc Lamport
  `COALESCE(MAX(lamport) for doc, 0) + 1`, returning the stored op; `listOps` SELECTs ops with
  `server_seq > sinceSeq` ordered ascending; `latestSnapshot` SELECTs the highest-version snapshot;
  `saveSnapshot` upserts on `(doc_id, version)` (`ON CONFLICT ... DO UPDATE`). Marshal `Uint8Array`↔`bytea`.
  Issue NO UPDATE/DELETE against `crdt_ops` (append-only). (FR-006, FR-007, FR-008, FR-009; Art. V.)
- [x] T014 [US2] Implement `packages/crdt/src/crdt-service.ts` (`CrdtService`): `load(docId)` = latest
  snapshot (apply its `state`, set `sinceSeq = version`) + `listOps(sinceSeq)` applied in order, returning
  the doc and `throughSeq`; `commit(input)` appends via the store and, when `snapshotEvery > 0` and the new
  `server_seq` is a multiple of it, takes an automatic snapshot; `snapshot(workspaceId, docId)` loads the
  doc and saves `encodeState(doc)` at `version = throughSeq` — deleting no ops. (FR-010, FR-011, FR-012,
  FR-013; Art. V.)
- [x] T015 [US2] Extend the barrel `packages/crdt/src/index.ts` to export `OpLogStore`, `StoredOp`,
  `Snapshot`, `AppendOpInput`, `boundLocalLog`, `PgOpLogStore`, `CrdtService`, `CrdtServiceDeps`,
  `LoadedDoc`. (FR-016.)

**Checkpoint**: Docs persist to the append-only log, load fast from snapshot + ops-since, snapshot
periodically, and provably reconstruct == full replay == live with full history retained — RECONSTRUCT
invariant green.

---

## Phase 5: User Story 3 - Scalar metadata converges by last-write-wins (Priority: P1)

**Goal**: Deterministically resolve single-valued node/edge metadata (status, assignee, due) across
concurrent writers by Lamport → server-seq → client-id, pure and order-independent.

**Independent Test**: Resolve a set of writes including a Lamport tie and confirm the documented winner;
reverse the order and confirm the same winner; resolve an empty set and confirm `undefined`.

### Tests for User Story 3 ⚠️ (unit)

- [x] T016 [P] [US3] Author `packages/crdt/src/scalar.unit.test.ts` for `resolveScalar`: picks the highest
  Lamport, breaking ties by `serverSeq` (so a Lamport-3/serverSeq-21 write beats a Lamport-2/serverSeq-99
  write); is order-independent (reverse input → same winner); returns `undefined` for no writes. (FR-014,
  SC-004.)

### Implementation for User Story 3

- [x] T017 [P] [US3] Implement `packages/crdt/src/scalar.ts`: `ScalarWrite<T>` (`value`, `lamport`,
  `serverSeq`, `clientId`); `compareScalar` total order (lamport, then serverSeq, then clientId);
  `resolveScalar(writes)` returns the LWW winner's value or `undefined` for an empty set — pure,
  order-independent. (FR-014; Art. IV.)
- [x] T018 [US3] Export `compareScalar`, `resolveScalar`, `ScalarWrite` from the barrel
  `packages/crdt/src/index.ts`. (FR-016.)

**Checkpoint**: Scalar LWW register resolves single-valued metadata deterministically and
order-independently.

---

## Phase 6: Polish & Gate

**Purpose**: Final verification across the package and the constitution's quality gate.

- [x] T019 Run the full gate green for `@novaflow/crdt`: `pnpm turbo run typecheck lint build` plus the
  Vitest `unit` + `integration` + `invariants` projects — 55 tests green total (in-memory CONVERGENCE +
  unit suites run everywhere; DB-backed RECONSTRUCT and integration suites skip cleanly without
  `TEST_DATABASE_URL`).
- [x] T020 Adversarial review of the CRDT convergence + append-only slice (per the constitution's risky-slice
  rule): confirm the engine issues no UPDATE/DELETE on `crdt_ops`, that snapshotting preserves the full op
  count, that `captureUpdate` leaks no listeners, and that both convergence cases hold under opposite apply
  orders.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. (Tables/trigger already exist in the database
  foundation; T004 only confirms them.)
- **Foundational (Phase 2)**: Depends on Setup. The Yjs adapter (T005) BLOCKS every later phase — US1
  convergence, US2's load/snapshot, and the DB-backed suites all build on it.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on the adapter. Pure in-memory; no database.
- **User Story 2 (Phase 4, P1)**: Depends on the adapter (T005). Port (T012) → Postgres adapter (T013) →
  service (T014) → barrel (T015); its invariant/integration tests (T009–T011) are DB-backed.
- **User Story 3 (Phase 5, P1)**: Depends only on the package scaffold — fully independent of the adapter,
  the op log, and US1/US2. Could be built first or in parallel.
- **Polish (Phase 6)**: Depends on all three stories.

### Within Each User Story

- US2: types/port before the Postgres adapter before the service; the named RECONSTRUCT invariant and the
  integration test are DB-backed and gate the load/snapshot behavior.
- US3: the unit test and `scalar.ts` are a single small, self-contained pair.

### Parallel Opportunities

- **Setup**: T002 and T003 touch different files — parallelizable; T001 (package.json + lockfile) and T004
  (confirm consumed schema) are independent.
- **US3 vs US1/US2**: `scalar.ts` + `scalar.unit.test.ts` (T016/T017) share no files with the adapter, op
  log, or service and can be developed entirely in parallel with US1 and US2.
- **US2 tests**: `crdt-service.integration.test.ts` (T010) and `op-log.unit.test.ts` (T011) are different
  files and parallelizable; the RECONSTRUCT invariant (T009) is its own file.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (Yjs adapter) → Phase 3 US1.
2. STOP and VALIDATE: the CONVERGENCE invariant proves offline edits merge with no loss/dup,
   order-independent — in memory, no database required.
3. Ship — collaborative content is provably convergent.

### Incremental Delivery

1. Setup + adapter → foundation ready.
2. US1 → CONVERGENCE green → the in-memory convergence MVP.
3. US2 → append-only op log + snapshot/load → RECONSTRUCT green (fast load, history preserved for
   time-travel).
4. US3 → scalar LWW register → deterministic single-valued metadata.

### Named Safety Invariants

- **CONVERGENCE** (Art. IV) — `packages/crdt/src/convergence.invariant.test.ts`: two offline checklist/text
  edits merge to a union with no lost or duplicated data, order-independent (in-memory).
- **RECONSTRUCT** (Art. V) — `packages/crdt/src/reconstruct.invariant.test.ts`: `load(snapshot + ops-since)`
  equals a full replay equals the live doc, and snapshotting preserves the full op history (DB-backed,
  skips cleanly without `TEST_DATABASE_URL`).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package (`packages/crdt`) and NO migration: the `crdt_ops` / `crdt_snapshots`
  tables and the `crdt_ops_append_only` trigger are owned by the database-foundation feature and consumed
  here.
- Yjs is reached ONLY through `yjs-adapter.ts` so it stays swappable (PRD §3); no other file imports `yjs`.
- The engine NEVER issues UPDATE/DELETE against `crdt_ops`; compaction is on the load path (snapshot +
  ops-since) and the client (`boundLocalLog`), never by deleting server ops (Art. V).
- DB-backed integration/invariant suites skip cleanly when `TEST_DATABASE_URL` is unset.
