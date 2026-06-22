# Feature Specification: DB-Backed Suites Skip Cleanly Without the Test Database

**Feature Branch**: `002b-testdb-skip`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Create test pools in `beforeAll` so DB suites skip without the env — the
`packages/database` test harness eagerly created a connection pool at the `describe` body level, which
`describe.skipIf` still evaluates, so any DB-less run (e.g. unit-only, or any developer/CI without
`TEST_DATABASE_URL`) crashed during test collection instead of skipping cleanly. Move pool creation into
`beforeAll`. Small fix."

## User Scenarios & Testing *(mandatory)*

<!--
  The constitution's quality gate states plainly: "DB-backed tests skip cleanly when TEST_DATABASE_URL is
  unset." The `packages/database` suites already gated themselves with `describe.skipIf(!hasTestDb)`, but
  Vitest still *runs the describe factory* to discover the cases inside it — so a `createTestPool()` call
  placed in the describe body executed even when the suite was meant to skip, and that call THROWS when
  `TEST_DATABASE_URL` is absent. The result: collection crashed, the run failed, and the "skips cleanly"
  promise was broken for anyone without a test database. This feature is the one-line-shaped fix that makes
  the skip actually clean: move pool creation into `beforeAll`, which Vitest does NOT run for a skipped
  suite. Each affected suite is independently runnable and verifiable.
-->

### User Story 1 - Run the suite without a test database and have DB suites skip, not crash (Priority: P1)

A developer or CI job runs the NovaFlow test gate (or just the `unit` / `invariants` projects) on a machine
that has no `TEST_DATABASE_URL` configured — the common case for a fast local loop or a unit-only CI lane.
The two DB-backed `packages/database` suites (`schema.integration.test.ts` and
`append-only.invariant.test.ts`) must be *skipped*, reported as skipped, and contribute zero failures. Before
this fix, each suite called `createTestPool()` at the `describe` body level; because `describe.skipIf` still
evaluates the describe factory to enumerate its cases, that eager call ran even for the skipped suite and
threw `TEST_DATABASE_URL is not set`, crashing collection and failing the whole run.

**Why this priority**: This is the only story, and it is the entire feature. It directly upholds a stated
constitutional quality-gate guarantee ("DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset"). A
broken skip path means every DB-less contributor and every unit-only CI lane is red through no fault of their
change — a hard blocker on the green-gate workflow, not a nicety.

**Independent Test**: With `TEST_DATABASE_URL` unset, run the Vitest `invariants` and `integration` projects
(or the whole gate). Confirm both `packages/database` DB suites are reported as *skipped*, the run exits
zero, and no `TEST_DATABASE_URL is not set` error appears. Verified at build time: 9 DB tests skip cleanly
without the env.

**Acceptance Scenarios**:

1. **Given** `TEST_DATABASE_URL` is unset, **When** the `append-only.invariant.test.ts` suite is collected,
   **Then** the suite is skipped (its `beforeAll` does not run, so `createTestPool()` is never called) and no
   `TEST_DATABASE_URL is not set` error is thrown.
2. **Given** `TEST_DATABASE_URL` is unset, **When** the `schema.integration.test.ts` suite is collected,
   **Then** the suite is skipped the same way and contributes zero failures.
3. **Given** `TEST_DATABASE_URL` is unset, **When** the full gate (or the `unit`-only lane) runs, **Then** it
   exits zero with the DB suites reported as skipped, not errored.
4. **Given** `TEST_DATABASE_URL` IS set to a reachable test database, **When** the two suites run, **Then**
   they execute fully: `beforeAll` creates the pool and applies migrations, each case runs against the DB,
   and `afterAll` closes the pool. Verified at build time: the same 9 DB tests pass with the env.

---

### Edge Cases

- **`describe.skipIf` still runs the factory**: the root cause. `describe.skipIf(!hasTestDb)(...)` does not
  prevent Vitest from invoking the describe callback to enumerate cases; it only marks the discovered cases
  as skipped. Any work done *eagerly in the describe body* (like `createTestPool()`) therefore still runs.
  The fix relies on `beforeAll` NOT being executed for a skipped suite.
- **`createTestPool()` throws by contract when the env is absent**: the harness deliberately throws
  `TEST_DATABASE_URL is not set` (`harness.ts:11`) rather than returning a dud pool — so it must only be
  called from a hook that a skipped suite will not run. `beforeAll` satisfies that; the describe body does
  not.
- **`afterAll` on a skipped suite**: with the env unset the suite is skipped, so neither `beforeAll` nor
  `afterAll` runs — `pool.end()` is never invoked on an undefined pool. (`pool` is a `let`, assigned only
  inside `beforeAll`.)
- **Env set but database unreachable**: out of scope for this fix. With the env present the suite runs and a
  genuine connection/migration failure surfaces as a real test error in `beforeAll`, which is the desired
  behavior — that is a broken database, not a missing one.
- **The `migrated` once-guard**: `applyMigrations` is idempotent per process (`harness.ts:15-22`); moving the
  call into `beforeAll` does not change that — migrations are still applied at most once per process across
  both suites.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The `packages/database` DB-backed test suites MUST NOT create a connection pool at the
  `describe` body level; pool creation MUST occur inside a `beforeAll` hook so a skipped suite never invokes
  it.
- **FR-002**: When `TEST_DATABASE_URL` is unset, both DB-backed suites
  (`append-only.invariant.test.ts`, `schema.integration.test.ts`) MUST skip cleanly via
  `describe.skipIf(!hasTestDb)` — contributing zero failures and throwing no `TEST_DATABASE_URL is not set`
  error during collection or execution.
- **FR-003**: When `TEST_DATABASE_URL` IS set, each suite MUST, in its `beforeAll`, create the pool via
  `createTestPool()` and apply the schema via `applyMigrations(pool)` before any case runs, preserving the
  pre-fix behavior of every DB-backed assertion.
- **FR-004**: The suite-level pool MUST be declared as a mutable `let pool: Pool` and assigned only inside
  `beforeAll`, so `beforeEach (resetDatabase)`, `afterAll (pool.end())`, and the test bodies all reference
  the same pool created for that run.
- **FR-005**: The fix MUST be confined to test files only — no change to the harness (`createTestPool`,
  `applyMigrations`, `resetDatabase`, `hasTestDb`), the migration runner, the schema, or any production
  source — preserving the harness's throw-on-missing-env contract unchanged.
- **FR-006**: The append-only safety invariant the database package proves (UPDATE/DELETE on `crdt_ops` and
  `audit_log` are blocked at the database, constitution Principle V) MUST remain intact and unchanged in
  behavior; only the timing of pool creation moves, not any assertion.

### Key Entities *(include if feature involves data)*

- **Test connection pool** (`pg.Pool`): the per-suite Postgres pool created from `TEST_DATABASE_URL`. Now
  created inside `beforeAll` (assigned to a `let pool: Pool`) instead of at the describe body; closed in
  `afterAll`. Not a product entity — a test fixture.
- **`hasTestDb` flag** (`harness.ts:7`): `!!process.env.TEST_DATABASE_URL`. Drives `describe.skipIf(!hasTestDb)`
  on both suites. Unchanged by this feature; the fix only changes *what runs* when the flag is false.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With `TEST_DATABASE_URL` unset, 100% of the `packages/database` DB-backed cases (9 at build
  time) are reported as *skipped* and 0% as failed or errored; no `TEST_DATABASE_URL is not set` error is
  emitted.
- **SC-002**: With `TEST_DATABASE_URL` unset, the Vitest run (gate, or any project lane that collects these
  suites) exits zero rather than crashing during collection.
- **SC-003**: With `TEST_DATABASE_URL` set to a reachable test database, 100% of the DB-backed cases (the
  same 9 at build time) execute and pass, identical to pre-fix behavior — the fix changes timing, not
  outcomes.
- **SC-004**: The change touches only test files (2 files, +15/−4 lines per the feature diff); zero
  production-source, harness, migration, or schema files change.

## Assumptions

- The harness contract is fixed: `createTestPool()` throws `TEST_DATABASE_URL is not set` when the env is
  absent (`harness.ts:11`), by design — the fix accommodates that contract rather than weakening it (it does
  NOT, e.g., make `createTestPool` return a null pool).
- Vitest semantics: `describe.skipIf(true)(...)` still executes the describe factory to enumerate cases but
  does NOT execute that suite's `beforeAll`/`beforeEach`/`afterAll` hooks or case bodies. Moving pool
  creation into `beforeAll` is therefore the correct lever.
- The two DB-backed suites in scope are exactly the ones in the feature diff:
  `packages/database/src/append-only.invariant.test.ts` and
  `packages/database/src/schema.integration.test.ts`. No other package's DB suites are touched by this fix.
- The append-only invariant and schema assertions themselves are correct and out of scope; this fix changes
  only when the pool is created, not what is asserted.
- This is a test-harness reliability fix, not a product behavior change; there is no user-facing surface, no
  API, no migration, and no new dependency.
- Safety property upheld by this feature: the constitutional gate guarantee **"DB-backed tests skip cleanly
  when `TEST_DATABASE_URL` is unset"** now holds for the `packages/database` suites — and the package's own
  append-only safety invariant (constitution Principle V) is preserved unchanged.
