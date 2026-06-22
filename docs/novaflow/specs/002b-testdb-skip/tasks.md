# Tasks: DB-Backed Suites Skip Cleanly Without the Test Database

**Feature Branch**: `002b-testdb-skip`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20). This feature is BUILT and merged
(commit `8564be2`); every task below reflects work that WAS performed and is marked complete.

**Input**: Design documents from `/specs/002b-testdb-skip/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for the user story)

**Tests**: This feature ships NO new `*.invariant.test.ts` of its own — it is a reliability fix to the SETUP
of two existing DB-backed suites. It directly touches a real named invariant suite,
`packages/database/src/append-only.invariant.test.ts` ("APPEND-ONLY: crdt_ops + audit_log reject
UPDATE/DELETE", constitution Principle V), and the integration suite
`packages/database/src/schema.integration.test.ts`, keeping both green. The change is verified by running
those suites with and without `TEST_DATABASE_URL`: **9 DB tests skip cleanly without it; 11 pass with it.**
DB-backed tests skipping cleanly when `TEST_DATABASE_URL` is unset is the exact constitutional gate guarantee
this fix restores.

**Organization**: A single user story (US1) — the whole feature. Tasks are dependency-ordered: confirm the
root cause, apply the identical relocation to each suite, then verify both the DB-less skip and the DB-present
pass paths plus the full gate.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies).
- **[Story]**: All tasks belong to US1 (the only story).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Establish the root cause)

**Purpose**: Confirm the failure mode before changing anything. No new package, dependency, or migration is
introduced by this fix.

- [x] T001 [US1] Reproduce the failure: with `TEST_DATABASE_URL` unset, run the Vitest `invariants` +
  `integration` projects and confirm that `packages/database/src/append-only.invariant.test.ts` and
  `packages/database/src/schema.integration.test.ts` throw `TEST_DATABASE_URL is not set` during collection
  (not skip) — because `createTestPool()` is called eagerly at the `describe` body level.
- [x] T002 [P] [US1] Confirm the harness contract (no edits): `createTestPool()` in
  `packages/database/src/testing/harness.ts` throws `new Error('TEST_DATABASE_URL is not set')` when the env
  is absent (line 11), and `hasTestDb = !!process.env.TEST_DATABASE_URL` (line 7) drives
  `describe.skipIf(!hasTestDb)`. Establish that the fix must accommodate the throw, not weaken it.
- [x] T003 [P] [US1] Confirm the Vitest project mapping (no edits) in `vitest.config.ts`:
  `*.invariant.test.ts` → `invariants`, `*.integration.test.ts` → `integration`, so both changed files run in
  the gate and must skip cleanly without the DB env.

---

## Phase 2: Foundational (Diagnosis)

**Purpose**: Pin the exact lever — `describe.skipIf` evaluates the describe factory but does NOT run a
skipped suite's `beforeAll`.

**⚠️ CRITICAL**: This diagnosis determines the one correct fix; it precedes any edit.

- [x] T004 [US1] Establish the Vitest semantics that make the fix work: `describe.skipIf(true)(...)` still
  invokes the describe callback to enumerate cases (so describe-body work runs) but does NOT invoke that
  suite's `beforeAll`/`beforeEach`/`afterAll` or case bodies. Therefore moving `createTestPool()` into
  `beforeAll` makes it run only when the suite actually runs (env present), and skip cleanly otherwise.

**Checkpoint**: Root cause and fix lever confirmed. The relocation can be applied identically to both suites.

---

## Phase 3: User Story 1 - DB suites skip without the env, run with it (Priority: P1) 🎯 MVP

**Goal**: Relocate pool creation from the `describe` body into `beforeAll` in both DB-backed
`packages/database` suites, so they skip cleanly when `TEST_DATABASE_URL` is unset and run fully when it is
set — preserving every existing assertion.

**Independent Test**: Run the two suites with `TEST_DATABASE_URL` unset (both reported as skipped, zero
failures, no `TEST_DATABASE_URL is not set` error) and then with it set to a reachable test DB (both run and
pass). Build-time result: 9 skip cleanly without the env; 11 pass with it.

### Implementation for User Story 1

- [x] T005 [P] [US1] Fix the named invariant suite
  `packages/database/src/append-only.invariant.test.ts`: add `import type { Pool } from 'pg';`; replace the
  describe-body `const pool = createTestPool(); beforeAll(() => applyMigrations(pool));` with
  `let pool: Pool;` and an async `beforeAll(async () => { pool = createTestPool(); await
  applyMigrations(pool); });`. Leave `beforeEach(() => resetDatabase(pool))`, `afterAll(() => pool.end())`,
  the `describe.skipIf(!hasTestDb)` guard, and every append-only assertion (blocks UPDATE/DELETE on
  `crdt_ops` and `audit_log`; TRUNCATE still allowed for the test reset) unchanged. (FR-001, FR-003, FR-004,
  FR-006; constitution Principle V.)
- [x] T006 [P] [US1] Apply the identical relocation to the integration suite
  `packages/database/src/schema.integration.test.ts`: add `import type { Pool } from 'pg';`; move pool
  creation into an async `beforeAll`; keep `let pool: Pool`, the `describe.skipIf(!hasTestDb)` guard,
  `beforeEach`/`afterAll`, and every schema assertion (core tables exist; adjacency + GIN + partial indexes
  present; insert/read a Task node; traverse an edge from both endpoints) unchanged. (FR-001, FR-002, FR-003,
  FR-004, FR-005.)
- [x] T007 [US1] Add an explaining comment in each suite documenting why the pool must be created in
  `beforeAll` ("skipIf still runs the describe factory, so eager pool creation would throw when the DB env is
  absent" / "Pool created in beforeAll so the suite skips cleanly when the DB env is absent"), so the
  constraint is not silently re-broken later.

**Checkpoint**: Both DB-backed suites create their pool in `beforeAll`; assertions untouched; the harness,
migration runner, and schema are unchanged.

---

## Phase 4: Verification & Gate

**Purpose**: Prove both paths and confirm the gate is green — the work that closed the fix.

- [x] T008 [US1] Verify the DB-less path: with `TEST_DATABASE_URL` unset, run the Vitest `invariants` +
  `integration` projects (and the `unit`-only lane) and confirm both `packages/database` DB suites are
  reported as *skipped*, the run exits zero, and no `TEST_DATABASE_URL is not set` error appears.
  **Result: 9 DB tests skip cleanly.** (FR-002, SC-001, SC-002.)
- [x] T009 [US1] Verify the DB-present path: with `TEST_DATABASE_URL` set to a reachable test database, run
  the two suites and confirm every case executes (pool created + migrations applied in `beforeAll`, cases
  run, pool closed in `afterAll`) and passes. **Result: 11 DB tests pass.** (FR-003, SC-003.)
- [x] T010 [US1] Confirm the change is test-only: `git show 002b-testdb-skip --stat` shows exactly two files
  changed (`append-only.invariant.test.ts`, `schema.integration.test.ts`, +15/−4) and no harness, migration,
  schema, or production-source file. Run the full gate (`pnpm turbo run typecheck lint build` + Vitest
  `unit` + `integration` + `invariants`) green and merge. (FR-005, SC-004.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — reproduce and confirm contracts first.
- **Foundational (Phase 2)**: Depends on Setup — the Vitest-semantics diagnosis (T004) determines the fix.
- **User Story 1 (Phase 3)**: Depends on the diagnosis. T005 and T006 are the same relocation applied to two
  different files and run in parallel; T007 folds the explaining comments into both.
- **Verification (Phase 4)**: Depends on US1 being applied. T008 (DB-less) and T009 (DB-present) prove the two
  paths; T010 confirms the boundary and runs the full gate.

### Within User Story 1

- T005 (`append-only.invariant.test.ts`) and T006 (`schema.integration.test.ts`) touch different files and
  carry no dependency on each other — parallel [P].
- The relocation precedes verification; both env paths (T008/T009) must pass before the gate (T010).

### Parallel Opportunities

- **Setup**: T002 and T003 read different files with no edits — parallel [P].
- **US1**: T005 and T006 edit different test files — parallel [P].
- **Verification**: T008 (env unset) and T009 (env set) exercise mutually exclusive environments and can be
  run independently.

---

## Implementation Strategy

### MVP (the whole feature)

1. Reproduce the crash with `TEST_DATABASE_URL` unset (T001) and confirm the harness throw-contract + Vitest
   project mapping (T002, T003).
2. Pin the lever: `describe.skipIf` runs the factory but not a skipped suite's `beforeAll` (T004).
3. Relocate pool creation into `beforeAll` in both suites, assertions untouched (T005–T007).
4. Verify both paths — skip cleanly without the env (T008), pass with it (T009) — and gate-green merge (T010).

### Named Safety Invariant

This feature ships no new invariant test. It touches and keeps green the existing named invariant suite
`packages/database/src/append-only.invariant.test.ts` ("APPEND-ONLY: crdt_ops + audit_log reject
UPDATE/DELETE", constitution Principle V), preserving its assertions verbatim while making it skip cleanly
without the DB env. Coverage rides the same Vitest `integration` + `invariants` gate that runs both changed
files.

---

## Notes

- [P] = different files, no dependencies. [US1] maps each task to the single user story.
- This fix touches ONLY two test files; no harness, migration runner, schema, or production source changes.
- The harness's deliberate throw-on-missing-env contract (`createTestPool` throws `TEST_DATABASE_URL is not
  set`) is preserved — the fix accommodates it by never calling `createTestPool` from a skipped suite.
- Build-time verification (commit `8564be2`): 9 DB tests skip cleanly without `TEST_DATABASE_URL`; 11 pass
  with it. DB-backed tests skipping cleanly when the env is unset is the constitutional gate guarantee this
  fix restores.
