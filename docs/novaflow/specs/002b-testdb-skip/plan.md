# Implementation Plan: DB-Backed Suites Skip Cleanly Without the Test Database

**Branch**: `002b-testdb-skip` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002b-testdb-skip/spec.md`

## Summary

Make the two DB-backed `packages/database` suites skip *cleanly* when `TEST_DATABASE_URL` is unset, honoring
the constitution's quality-gate guarantee. Root cause: both suites called `createTestPool()` at the
`describe` body level. `describe.skipIf(!hasTestDb)(...)` still runs the describe factory to enumerate its
cases, so that eager call executed even for a suite meant to skip — and `createTestPool()` throws
`TEST_DATABASE_URL is not set` by contract (`harness.ts:11`), crashing collection on any DB-less run.

The fix is to move pool creation out of the describe body and into `beforeAll`, which Vitest does NOT execute
for a skipped suite. In both files the pre-fix shape

```ts
const pool = createTestPool();
beforeAll(() => applyMigrations(pool));
```

becomes

```ts
let pool: Pool;
beforeAll(async () => {
  pool = createTestPool();
  await applyMigrations(pool);
});
```

with an added `import type { Pool } from 'pg'`. `beforeEach(() => resetDatabase(pool))` and
`afterAll(() => pool.end())` are unchanged and now reference the `let`-bound pool. No production source, no
harness function, no migration, and no schema changes.

**Technical approach**: a confined, test-only change to two files in `packages/database/src`. Verified at
build time per the commit message: **9 DB tests skip cleanly without `TEST_DATABASE_URL`; 11 pass with it.**

## Technical Context

**Language/Version**: TypeScript (strict) on Node, per the locked stack.

**Primary Dependencies**: Vitest (test runner; the `unit` / `integration` / `invariants` projects defined in
`vitest.config.ts`); `pg` (`Pool`, imported as a type only in the changed files); the in-package test harness
`packages/database/src/testing/harness.ts` (`createTestPool`, `applyMigrations`, `resetDatabase`,
`hasTestDb`) and `runMigrations` / `TRUNCATE_ORDER` it depends on — all **reused unchanged**.

**Storage**: PostgreSQL via raw `pg`, reached only when `TEST_DATABASE_URL` is set. This feature adds no
schema, no migration, and no new SQL; it reads the existing harness behavior only.

**Testing**: Vitest projects (`vitest.config.ts`): files match `*.invariant.test.ts` → `invariants`,
`*.integration.test.ts` → `integration`. The two changed files belong to those projects:
`packages/database/src/append-only.invariant.test.ts` (invariants) and
`packages/database/src/schema.integration.test.ts` (integration). Both gate on `describe.skipIf(!hasTestDb)`.

**Target Platform**: Node test runner (local dev and CI). No runtime/product surface.

**Project Type**: Library package fix — `packages/database` test harness usage. No app, route, or UI is
involved.

**Performance Goals**: N/A. The change moves a pool-creation call into a hook; it has no runtime performance
characteristic of its own. The intended outcome is binary: DB-less runs skip instead of crash.

**Constraints**: Honor the constitutional gate guarantee — "DB-backed tests skip cleanly when
`TEST_DATABASE_URL` is unset." Preserve the harness's throw-on-missing-env contract (`createTestPool` still
throws). Confine the change to test files; touch no production source, harness function, migration, or schema.

**Scale/Scope**: Tiny. Two test files, +15/−4 lines (per `git show 002b-testdb-skip --stat`). Affects 9
skipped / 11 passing DB cases depending on the env.

## Constitution Check

*GATE: re-checked after the design below. All touched principles PASS.*

- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. The append-only safety property the database
  package proves — `crdt_ops` and `audit_log` reject UPDATE/DELETE at the database, so history and audit
  cannot be rewritten — is asserted by `packages/database/src/append-only.invariant.test.ts`, one of the two
  files this feature touches. This feature changes ONLY *when* that suite's pool is created (moving it into
  `beforeAll`); every append-only assertion (blocks UPDATE/DELETE on `crdt_ops` and `audit_log`, TRUNCATE
  still allowed for the test reset) is byte-for-byte unchanged. The fix makes the invariant suite runnable
  with the env and cleanly skippable without it — strengthening, not weakening, the trust spine.

- **IX. API & error discipline** — PASS (test-harness analogue). The harness deliberately surfaces a precise,
  named failure (`Error('TEST_DATABASE_URL is not set')`) rather than a silent dud pool; this feature
  preserves that contract and ensures it can never be hit on an intentionally skipped run, so a DB-less gate
  no longer "blank-screens" with a misleading collection crash. No production error envelope is touched.

- **X. Clean / hexagonal architecture** — PASS. The change is confined to the test layer of a single package
  and reuses the existing `packages/database/src/testing/harness.ts` port (`createTestPool`,
  `applyMigrations`, `resetDatabase`, `hasTestDb`) unchanged. No infrastructure leaks into domain; no new
  pattern, dependency, or package is introduced. Strict TS is preserved (the new `let pool: Pool` is typed
  via `import type { Pool } from 'pg'`).

**Quality gate / workflow guarantee** — this feature *implements* the constitution's Development Workflow
clause "DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset" for the `packages/database` suites.
That is the property this fix exists to restore.

Not touched by this feature (no gate impact): I Graph integrity, II Multi-tenancy, III Authorization, IV CRDT
correctness, VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE — this is a test-collection timing fix
with no product surface, no new graph/edge behavior, no auth path, no collaborative op, no untrusted code,
and no personal-data path.

### Named safety-invariant test

This feature ships **no new `*.invariant.test.ts` of its own** — it is a reliability fix to how an existing
invariant suite is set up. It does, however, directly touch and keep green a real named invariant test:
**`packages/database/src/append-only.invariant.test.ts`** ("APPEND-ONLY: crdt_ops + audit_log reject
UPDATE/DELETE", constitution Principle V). Its correctness is preserved verbatim; this feature only relocates
its pool creation so the suite runs with the DB env and skips cleanly without it. The fix is otherwise
covered by the same Vitest `integration` + `invariants` gate that runs both changed files.

## Project Structure

### Documentation (this feature)

```text
specs/002b-testdb-skip/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ — no open question, no schema change, no contract. The fix is a
two-file test-setup relocation.)

### Source Code (repository root) — real monorepo paths

```text
packages/database/src/
├── append-only.invariant.test.ts        # CHANGED: + import type { Pool } from 'pg';
│                                         #   pool moved from describe body into beforeAll
│                                         #   (let pool: Pool; beforeAll → createTestPool + applyMigrations).
│                                         #   NAMED INVARIANT suite (Principle V) — assertions unchanged.
├── schema.integration.test.ts           # CHANGED: same relocation (+ import type { Pool };
│                                         #   let pool: Pool; beforeAll → createTestPool + applyMigrations).
│                                         #   Integration suite — assertions unchanged.
└── testing/
    └── harness.ts                        # REUSE (no change): createTestPool throws when env unset
                                          #   (line 11); hasTestDb (line 7); applyMigrations once-guard
                                          #   (lines 15-22); resetDatabase via TRUNCATE.

vitest.config.ts                          # REUSE (no change): defines unit/integration/invariants projects;
                                          #   *.invariant.test.ts → invariants, *.integration.test.ts →
                                          #   integration. The two changed files run here.
```

**Structure Decision**: A surgical, test-only fix inside `packages/database`. No new package, no migration,
no production-source change. The two DB-backed suites are edited in place to create their pool in `beforeAll`;
the shared harness (`testing/harness.ts`) and the Vitest project config are reused unchanged. This is the
minimal change that satisfies the constitutional gate guarantee while preserving the harness's deliberate
throw-on-missing-env contract — in line with Principle X (confine to the test layer, reuse the existing port).

## Complexity Tracking

No constitutional deviations. The change relocates one pool-creation call per suite into `beforeAll`, adds a
`let pool: Pool` and an `import type { Pool }`, and touches nothing else. It introduces no new package,
dependency, migration, or architectural pattern. Complexity Tracking is therefore not applicable.
