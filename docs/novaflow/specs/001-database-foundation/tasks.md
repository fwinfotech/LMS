# Tasks: Database Foundation — Authoritative Graph Store & Append-Only Triggers

**Feature Branch**: `001-database-foundation`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below is complete and merged on `main`.

**Input**: Design documents from `/specs/001-database-foundation/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus
integration coverage (Vitest projects `integration` / `invariants`). The named safety invariant guarding
this feature is **`crdt_ops` and `audit_log` are append-only — `UPDATE` and `DELETE` are rejected at the
database** (constitution Principles I & V), proven by
`packages/database/src/append-only.invariant.test.ts`. DB-backed tests skip cleanly when
`TEST_DATABASE_URL` is unset.

**Organization**: Tasks are grouped by user story so each story is independently demonstrable. US1 (the
schema + idempotent runner) is the MVP and the hard dependency of everything else. US2 (append-only
triggers) is the named safety invariant. US3 (indexes / traversability) and US4 (test harness) ride on the
same package.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the `@novaflow/database` package and its build/typecheck wiring before any schema or
runner code. This is the first package to take a real runtime dependency (`pg`) and to add `tsx` to the
root toolchain for its CLI.

- [x] T001 Create the package manifest `packages/database/package.json`: name `@novaflow/database`, ESM
  (`"type": "module"`), the `pg` `^8.13.1` dependency and `@types/pg` dev dependency, two `exports`
  entry points (`.` → `dist/index.js`, `./testing` → `dist/testing/harness.js`), and scripts `typecheck`,
  `lint`, `build` (tsup), and `db:push` (tsx).
- [x] T002 [P] Add `packages/database/tsconfig.json` extending `../../tsconfig.base.json` with
  `types: ["node"]` and `include: ["src"]`.
- [x] T003 [P] Add `packages/database/tsup.config.ts` building `src/index.ts` and `src/testing/harness.ts`
  to ESM with `dts`, `clean`, `sourcemap`, `target: node20`.
- [x] T004 [P] Add the root toolchain wiring: add `tsx` `^4.19.2` to the root `package.json`
  devDependencies (for the `db:push` CLI) and register the `@novaflow/database/testing` path alias in the
  root `tsconfig.json` (`packages/database/src/testing/harness.ts`); update `pnpm-lock.yaml`.

---

## Phase 2: Foundational (pg Pool + Schema Constants)

**Purpose**: Provide the `pg` pool helpers and the canonical table-name / truncation-order constants that
BOTH the migration runner and the test harness depend on. No migration or harness work begins until these
exist.

**⚠️ CRITICAL**: The runner (US1) and the harness (US4) both import these; they are shared foundation.

- [x] T005 [P] Implement `packages/database/src/pool.ts`: `createPool(config | connectionString)` for
  isolated pools, `getPool(connectionString = process.env.DATABASE_URL)` lazily creating a process-wide
  primary pool (throwing `DATABASE_URL is not set` when absent), `closePool()`, and re-export `Pool` /
  `PoolClient` types from `pg`. (FR-016.)
- [x] T006 [P] Implement `packages/database/src/schema.ts`: the `TABLES` constant map (canonical table
  names, PRD §5.2) and the leaf→root `TRUNCATE_ORDER` array used by the harness reset. (FR-020.)

**Checkpoint**: Pools can be created and the canonical table names / reset order exist and typecheck.

---

## Phase 3: User Story 1 - A durable, graph-shaped, multi-tenant schema to build on (Priority: P1) 🎯 MVP

**Goal**: Define the full physical schema as inlined SQL migrations and an idempotent, transactional runner
that stands the schema up from nothing and re-runs safely. Every graph row carries `workspace_id`.

**Independent Test**: Point the runner at an empty Postgres, apply it, confirm the core graph + CRDT +
audit tables exist; insert a `Task` node and read it back by `(workspace_id, type)`; re-run and confirm 0
migrations applied.

### Tests for User Story 1 ⚠️ (written FIRST, must FAIL before implementation)

- [x] T007 [US1] Add the schema integration suite
  `packages/database/src/schema.integration.test.ts` (guarded by `describe.skipIf(!hasTestDb)`):
  (a) the core graph + CRDT + audit tables (`accounts`, `audit_log`, `crdt_ops`, `crdt_snapshots`, `edges`,
  `nodes`, `workspaces`) all exist in `information_schema.tables`; (b) insert a `Task` node with
  `properties = {"title":"Ship"}` and read it back by `WHERE workspace_id=$1 AND type='Task'`, asserting
  `properties->>'title' = 'Ship'`. (FR-002, FR-003, FR-014; SC-001.)

### Implementation for User Story 1

- [x] T008 [US1] Author migration `0001_init` (the `INIT` SQL constant) in
  `packages/database/src/migrations.ts`: create `workspaces`, `accounts` (+ partial unique
  `lower(email) WHERE deleted IS NULL`), `workspace_members` (`PK (workspace_id, account_id)`, FKs to
  workspaces + accounts), `nodes` (FK workspaces, jsonb `properties`, soft-delete), `edges` (FKs nodes,
  soft-delete), `crdt_ops` (`bigserial server_seq` PK, `workspace_id`, `doc_id`, `bytea op`, `lamport`,
  `client_id`), `crdt_snapshots` (`PK (doc_id, version)`, `bytea state`), and `audit_log` (with the
  hash-chain columns `seq`/`prev_hash`/`hash` present from the start). All `CREATE TABLE IF NOT EXISTS`.
  (FR-001..FR-007, FR-013.)
- [x] T009 [US1] Define the `Migration` interface and the ordered `MIGRATIONS` array in
  `packages/database/src/migrations.ts`, registering `0001_init` (then `0002_append_only` from US2). Inline
  the SQL as TS string constants (no `.sql` files) so the package is bundle-safe between `src` and `dist`.
  (FR-015.)
- [x] T010 [US1] Implement the runner `packages/database/src/migrate.ts` — `runMigrations(pool)`: create
  `_migrations (name PK, applied_at)` if absent, then for each migration not already recorded, run its SQL
  and its `_migrations` insert inside a single `BEGIN`/`COMMIT` (rolling back + releasing the client on
  error), and return the names actually applied. Idempotent on re-run. (FR-014; SC-003.)
- [x] T011 [US1] Implement the package public surface `packages/database/src/index.ts`: export
  `runMigrations`, `Migration` + `MIGRATIONS`, the pool helpers (`createPool`/`getPool`/`closePool` +
  `Pool`/`PoolClient` types), and `TABLES`/`TRUNCATE_ORDER`. (FR-020.)
- [x] T012 [US1] Run `schema.integration.test.ts` (T007) green against `TEST_DATABASE_URL` and confirm the
  runner is idempotent (a second `runMigrations` applies nothing).

**Checkpoint**: The schema stands up from an empty database in one idempotent, transactional pass and graph
data can be persisted and queried by `(workspace_id, type)` — the MVP.

---

## Phase 4: User Story 2 - Tamper-evident history: the op log and audit log are append-only (Priority: P1)

**Goal**: Make `crdt_ops` and `audit_log` append-only at the database via triggers, so history (time-travel)
and the audit ledger cannot be rewritten even under raw SQL — while leaving `TRUNCATE` exempt for the test
reset. This is the feature's named safety invariant.

**Independent Test**: Seed a workspace, insert a `crdt_ops` row and an `audit_log` row, attempt `UPDATE` and
`DELETE` on each and confirm rejection with an `append-only` error; confirm `TRUNCATE` still succeeds.

### Tests for User Story 2 ⚠️ (written FIRST, must FAIL before implementation)

- [x] T013 [US2] **NAMED SAFETY INVARIANT** — add
  `packages/database/src/append-only.invariant.test.ts` (`describe.skipIf(!hasTestDb)`): seed a workspace,
  then assert (1) `UPDATE crdt_ops` rejects with `/append-only/`, (2) `DELETE FROM crdt_ops` rejects,
  (3) `UPDATE audit_log` rejects, (4) `DELETE FROM audit_log` rejects, and (5) `TRUNCATE` of those tables
  via `resetDatabase` still succeeds (count goes to 0). Five tests. (FR-008, FR-009; SC-002, SC-005;
  Principles I & V.)

### Implementation for User Story 2

- [x] T014 [US2] Author migration `0002_append_only` (the `APPEND_ONLY` SQL constant) in
  `packages/database/src/migrations.ts`: a `novaflow_block_mutation()` plpgsql function that
  `RAISE EXCEPTION 'append-only: % on % is not permitted'` with `ERRCODE = 'restrict_violation'`, plus
  `crdt_ops_append_only` and `audit_log_append_only` triggers (`BEFORE UPDATE OR DELETE ... FOR EACH ROW`).
  Use `DROP TRIGGER IF EXISTS` + `CREATE OR REPLACE FUNCTION` so re-application is safe. Register the
  migration in the `MIGRATIONS` array after `0001_init`. (FR-008, FR-009.)
- [x] T015 [US2] Run `append-only.invariant.test.ts` (T013) green; confirm all five tests pass against
  `TEST_DATABASE_URL` and that `TRUNCATE` (row-trigger-exempt) still clears the append-only tables.

**Checkpoint**: History and audit are physically unrewritable — the named safety invariant holds under raw
SQL, and the harness can still reset.

---

## Phase 5: User Story 3 - The graph is efficiently traversable and queryable (Priority: P2)

**Goal**: Index the graph for its real access patterns at schema-creation time — `(workspace_id, type)` +
GIN(`properties`) + partial live-node index on `nodes`, bidirectional adjacency on `edges`, and ordered
`(doc_id, server_seq)` replay on `crdt_ops` — so every downstream read is indexed by default. These indexes
ship inside the same `0001_init` migration.

**Independent Test**: Apply the schema, inspect `pg_indexes` for the bidirectional edge indexes, the GIN
properties index, and the partial live index; insert `A depends_on B` and confirm it is reachable as an
outgoing edge of A and an incoming edge of B.

### Tests for User Story 3 ⚠️ (written FIRST, must FAIL before implementation)

- [x] T016 [US3] Extend `packages/database/src/schema.integration.test.ts`: (a) assert `edges` has
  `edges_out_idx` and `edges_in_idx`, and `nodes` has `nodes_properties_gin` and `nodes_live_idx` (via
  `pg_indexes`); (b) insert nodes A and B and an `A depends_on B` edge, then assert the edge is returned
  both when querying outgoing edges of A (`from_id`) and incoming edges of B (`to_id`). (FR-010, FR-011;
  SC-004.)

### Implementation for User Story 3

- [x] T017 [US3] In migration `0001_init` (`packages/database/src/migrations.ts`) add the node indexes:
  `nodes_workspace_type_idx (workspace_id, type)`, `nodes_properties_gin USING gin (properties)`, and the
  partial `nodes_live_idx (workspace_id, type) WHERE deleted IS NULL`. (FR-010.)
- [x] T018 [US3] In migration `0001_init` add the bidirectional edge adjacency indexes
  `edges_out_idx (workspace_id, from_id, type) WHERE deleted IS NULL` and
  `edges_in_idx (workspace_id, to_id, type) WHERE deleted IS NULL`, plus the `crdt_ops` replay indexes
  `crdt_ops_doc_idx (doc_id, server_seq)` and `crdt_ops_ws_idx (workspace_id, doc_id, server_seq)`, and
  `audit_log_ws_idx (workspace_id, seq)`. (FR-011, FR-012.)
- [x] T019 [US3] Run the extended `schema.integration.test.ts` (T016) green: index presence and
  bidirectional edge traversal both pass.

**Checkpoint**: The graph is indexed for both-endpoint traversal and JSON-property queries; an edge is
reachable in one indexed lookup from either end.

---

## Phase 6: User Story 4 - A test harness every DB-backed feature inherits (Priority: P2)

**Goal**: Ship the shared Vitest harness — `hasTestDb`, `createTestPool`, `applyMigrations` (memoized),
`resetDatabase` (leaf→root TRUNCATE) — exposed via the `@novaflow/database/testing` entry point, plus the
`db:push` CLI for standing the schema up against a real database.

**Independent Test**: With `TEST_DATABASE_URL` unset, `hasTestDb` is false and DB-backed suites skip; with
it set, `createTestPool` + `applyMigrations` stand the schema up and `resetDatabase` empties every table
between cases.

- [x] T020 [US4] Implement `packages/database/src/testing/harness.ts`: `hasTestDb`
  (`!!process.env.TEST_DATABASE_URL`), `createTestPool()` (throws when unset, `max: 4`),
  `applyMigrations(pool)` (memoized with a module-level `migrated` flag so the schema is applied once per
  process), and `resetDatabase(pool)` (`TRUNCATE ${TRUNCATE_ORDER} RESTART IDENTITY CASCADE`, which bypasses
  the append-only row triggers). (FR-017, FR-018.)
- [x] T021 [US4] Implement the CLI `packages/database/src/bin/db-push.ts`: read
  `DATABASE_URL ?? TEST_DATABASE_URL` (exit non-zero with a clear message if neither is set), run
  `runMigrations`, and log the applied migration names (or "Schema already up to date."). Wire it to the
  `db:push` package script. (FR-019.)
- [x] T022 [US4] Confirm both DB-backed suites (`schema.integration.test.ts`,
  `append-only.invariant.test.ts`) use `describe.skipIf(!hasTestDb)` and skip cleanly with
  `TEST_DATABASE_URL` unset, and that they pass with it set. (FR-018; SC-005.)

**Checkpoint**: Every later DB-backed feature can import the harness to apply the schema and reset between
cases, and any environment can stand the schema up with one `db:push`.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Final verification against the gate.

- [x] T023 [P] Confirm strict-TypeScript typecheck and lint pass for the package
  (`pnpm --filter @novaflow/database typecheck lint`) and that the ESM build emits both entry points
  (`dist/index.js`, `dist/testing/harness.js`) with their `.d.ts`.
- [x] T024 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest
  `integration` + `invariants` projects, confirming the 4 integration and 5 append-only invariant tests
  pass against `TEST_DATABASE_URL` and skip cleanly without it.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the first package in the data layer.
- **Foundational (Phase 2)**: Depends on Setup. `pool.ts` and `schema.ts` (constants) BLOCK both the runner
  and the harness.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (the runner imports `MIGRATIONS`; tests
  import the harness which imports the pool + schema constants).
- **User Story 2 (Phase 4, P1)**: Depends on US1 — `0002_append_only` is registered after `0001_init` and
  the invariant test seeds via the schema US1 creates.
- **User Story 3 (Phase 5, P2)**: Rides inside `0001_init` (US1) — the indexes are added to the same
  migration; depends on US1's tables existing.
- **User Story 4 (Phase 6, P2)**: Depends on Foundational (`schema.ts` `TRUNCATE_ORDER`) and US1 (something
  to apply/reset); the harness is what US1–US3's tests already consume.
- **Polish (Phase 7)**: Depends on all stories being complete.

### User Story Dependencies

- **US1 (P1)**: The MVP. Hard dependency of every other story.
- **US2 (P1)**: After US1 (its trigger migration is `0002`, ordered after `0001_init`).
- **US3 (P2)**: Part of US1's `0001_init` migration (indexes alongside the tables).
- **US4 (P2)**: After Foundational + US1; it is the test-time twin the other stories' suites already use.

### Within Each User Story

- Tests (T007, T013, T016) were written before their implementation tasks and verified failing first.
- Foundational `pool.ts`/`schema.ts` before the runner and harness.
- Migration `0001_init` (tables, US1) before `0002_append_only` (triggers, US2); both ordered in
  `MIGRATIONS`.
- The harness `applyMigrations`/`resetDatabase` before any DB-backed suite can run.

### Parallel Opportunities

- **Setup**: T002, T003, T004 touch different files — parallel after T001.
- **Foundational**: T005 (`pool.ts`) and T006 (`schema.ts`) touch different files — parallel.
- **Cross-story**: US3's indexes were authored into the same `0001_init` block as US1's tables (one file,
  serialized); US2's trigger migration and US4's harness are independent files and could be developed
  alongside once the runner and pool exist.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: the runner stands the schema up from empty, idempotently and transactionally, and a
   `Task` node round-trips by `(workspace_id, type)`.
3. Ship — the product now has durable, graph-shaped, multi-tenant storage.

### Incremental Delivery

1. Setup + Foundational → pool + constants ready.
2. US1 → schema + idempotent runner (MVP: storage exists).
3. US2 → append-only triggers (the named safety invariant: history is tamper-evident).
4. US3 → indexes (the graph is traversable/queryable by default — shipped within `0001_init`).
5. US4 → test harness + `db:push` CLI (every downstream feature inherits the test floor).

### Named Safety Invariant

**`crdt_ops` and `audit_log` are append-only — `UPDATE` and `DELETE` are rejected at the database** —
proven by `packages/database/src/append-only.invariant.test.ts` (5 tests; Vitest `invariants` project).
`TRUNCATE` remains exempt so `resetDatabase` can reset between cases. (Constitution Principles I & V.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature is **ORM-free by design**: raw `pg` + an inline-SQL migration runner (the constitution's
  documented "deliberate deviation"); no Prisma, no generated client, no `.sql` files.
- The `idempotency_keys` table (Art. VI's exactly-once store) is NOT part of this feature; it was added by a
  later migration. This feature ships the append-only substrate exactly-once writes later build on.
- The `audit_log` hash-chain columns ship here but the chain-computation logic is deferred to the later
  audit-ledger feature (019).
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Keep the gate green (`pnpm turbo run typecheck lint build` + Vitest `integration`/`invariants`).
