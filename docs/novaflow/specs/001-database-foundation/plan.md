# Implementation Plan: Database Foundation — Authoritative Graph Store & Append-Only Triggers

**Branch**: `001-database-foundation` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-database-foundation/spec.md`

**Note**: As-built plan, backfilled 2026-06-20 from the merged code on `main` (commit
`001-database-foundation: authoritative graph store + append-only triggers (Art. I, II, V, VI)`).

## Summary

Stand up `@novaflow/database` — the authoritative Postgres graph store every DB-backed NovaFlow feature
inherits (PRD §5.2). It ships the physical schema (tenancy + graph + CRDT + audit tables), the indexes that
make the graph traversable and queryable, the append-only triggers that make history and audit
tamper-evident, an inline-SQL migration runner, the `pg` pool helpers, and the Vitest test harness all
downstream DB-backed code builds on.

The implementation is **deliberately ORM-free** — raw `pg` plus a hand-written migration runner instead of
Prisma — because the schema is raw-SQL-shaped (`bytea` ops, `bigserial` seq, GIN / partial / adjacency
indexes, and append-only triggers an ORM cannot model cleanly) and the self-host story stays simpler. This
is the first feature to exercise that documented "deliberate deviation."

**Technical approach** (as built): migrations are inlined as TypeScript string constants in
`migrations.ts` (two migrations: `0001_init`, `0002_append_only`) rather than read from `.sql` files, so the
package is bundle-safe between `src` and `dist`. `migrate.ts` applies each not-yet-recorded migration in its
own transaction alongside a `_migrations` bookkeeping insert, making the runner idempotent. `pool.ts`
provides isolated and process-wide `pg` pools. `schema.ts` exports canonical table names and a leaf→root
`TRUNCATE_ORDER`. `testing/harness.ts` provides `hasTestDb`, `createTestPool`, `applyMigrations`
(memoized), and `resetDatabase` (TRUNCATE, which bypasses the append-only row triggers). The named safety
invariant — **`crdt_ops`/`audit_log` reject `UPDATE` and `DELETE`** — is proven by
`append-only.invariant.test.ts` (5 tests); schema existence, index presence, node-by-`(workspace,type)`
read, and bidirectional edge traversal are proven by `schema.integration.test.ts` (4 tests).

## Technical Context

**Language/Version**: TypeScript (strict, `extends ../../tsconfig.base.json`) on Node 20 (tsup
`target: node20`), per the locked stack. ESM-only output.

**Primary Dependencies**: `pg` `^8.13.1` (raw Postgres driver — `Pool`, `PoolClient`, `PoolConfig`);
`@types/pg` `^8.11.10` (dev). Build via `tsup` (esm, dts, sourcemaps); the `db:push` CLI runs under `tsx`
`^4.19.2` (added to the root devDependencies by this feature). No ORM, no query builder, no generated
client.

**Storage**: PostgreSQL — the authoritative graph store itself. Tables (migration `0001_init`):
`workspaces`, `accounts`, `workspace_members`, `nodes`, `edges`, `crdt_ops`, `crdt_snapshots`, `audit_log`.
`jsonb` for `properties`/`payload`, `bytea` for CRDT op/snapshot state, `bigserial` for `crdt_ops.server_seq`
and `audit_log.seq`, `uuid` PKs defaulted via `gen_random_uuid()`. GIN, partial, and bidirectional-adjacency
indexes. Append-only triggers (migration `0002_append_only`).

**Testing**: Vitest projects — `integration` (`schema.integration.test.ts`: tables exist, indexes exist,
node insert/read by `(workspace_id, type)`, bidirectional edge traversal) and `invariants`
(`append-only.invariant.test.ts`: `crdt_ops`/`audit_log` reject `UPDATE`/`DELETE`, TRUNCATE still allowed).
Both suites use `describe.skipIf(!hasTestDb)` and so skip cleanly when `TEST_DATABASE_URL` is unset.

**Target Platform**: Node 20 server / CI / developer laptop / self-host against any reachable PostgreSQL.
No browser, no mobile, no HTTP surface — this is a backend library package.

**Project Type**: Library package in the NovaFlow monorepo (`packages/database`), consumed by later
application services and apps. Two entry points: `.` (`src/index.ts`) and `./testing`
(`src/testing/harness.ts`).

**Performance Goals**: Access patterns are indexed by design — `(workspace_id, type)` and partial
live-node lookup on `nodes`, GIN containment on `properties`, bidirectional adjacency on `edges`, and
`(doc_id, server_seq)` ordered replay on `crdt_ops`. No per-feature latency target beyond "every core read
is indexed, not a sequential scan."

**Constraints**: Append-only is enforced in the database (not the app), so it holds under raw SQL access;
the migration runner must be idempotent and transactional (no half-migrated state); migration SQL must be
bundle-safe (inlined, no fs/`import.meta.url`); pool/harness helpers fail fast when their connection-string
env var is unset; DB-backed tests must skip cleanly with no test DB.

**Scale/Scope**: One package, 13 new files (8 graph/CRDT/audit/tenancy tables, 2 migrations, 1 runner, 1
pool module, 1 schema-constants module, 1 harness, 1 CLI, 2 test suites) plus two one-line root config
edits. No HTTP route, no UI, no application service.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. Nodes and edges are the only graph model and
  this feature is where they physically live: `nodes`/`edges` with bidirectional adjacency so a relationship
  is traversable from both ends without duplication. The feature ships its **named safety-invariant test**,
  `packages/database/src/append-only.invariant.test.ts`, proving the append-only property (the trust spine);
  `schema.integration.test.ts` additionally proves graph traversal and node-by-`(workspace,type)` read.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. Every graph row carries
  `workspace_id`: `nodes` and `edges` are foreign-keyed to `workspaces`, `crdt_ops` carries `workspace_id`,
  and `workspace_members` ties accounts into workspaces. Isolation is made a property of the schema here so
  the application layer (later features) can keep workspace context explicit, never inferred. The
  integration tests insert and read strictly within a seeded workspace.
- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. This is the principle this feature exists to make
  physical. `crdt_ops` and `audit_log` are append-only: the `novaflow_block_mutation` plpgsql function plus
  the `crdt_ops_append_only` / `audit_log_append_only` `BEFORE UPDATE OR DELETE FOR EACH ROW` triggers raise
  `restrict_violation` on any mutation, so history (the time-travel source of truth) and the audit ledger
  cannot be rewritten — even under raw SQL. Triggers are row-level so `TRUNCATE` stays exempt for the test
  reset. Proven by the 5-test named invariant suite.
- **VI. Idempotency & exactly-once** — PARTIAL / FOUNDATION. The commit title cites Art. VI, and this
  feature lays its foundation: the migration runner is itself idempotent (re-running applies nothing) and
  every later exactly-once write builds on the append-only op log shipped here. However, the
  `idempotency_keys` table and the unique-natural-key write path that fully satisfy Art. VI are **not** in
  this feature's boundary — they were added by a later migration. This feature ships no idempotency table;
  it ships the durable, append-only substrate exactly-once semantics will later rely on.
- **X. Clean / hexagonal architecture** — PASS. The domain depends on no infrastructure beyond `pg`; logic
  lives in a framework-agnostic package (`@novaflow/database`) reused by every server/app downstream, with
  no back-edges. Strict TypeScript throughout; the runner and harness are small, pure, and explicitly
  exported via two stable entry points (`.` and `./testing`).

Not touched by this feature (no gate impact): **III** Authorization (no roles/routes here), **IV** CRDT
correctness (this ships the `crdt_ops`/`crdt_snapshots` storage shape but no Yjs/merge logic — that lives in
`@novaflow/crdt`), **VII** Sandbox & egress, **VIII** Privacy & E2EE, **IX** API & error discipline (no HTTP
surface). These are satisfied by later features that consume this store.

**Named safety-invariant test for this feature**:
`packages/database/src/append-only.invariant.test.ts` (Vitest `invariants` project) — proves
`crdt_ops`/`audit_log` reject `UPDATE` and `DELETE` while permitting `TRUNCATE` for the harness reset.

## Project Structure

### Documentation (this feature)

```text
specs/001-database-foundation/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/: the schema IS the data model and lives in
`packages/database/src/migrations.ts`; there is no HTTP contract in this feature.)

### Source Code (repository root) — real monorepo paths

```text
packages/database/
├── package.json                              # @novaflow/database: pg dep, ./ + ./testing exports, db:push script
├── tsconfig.json                             # extends tsconfig.base.json, types: ["node"]
├── tsup.config.ts                            # esm build of src/index.ts + src/testing/harness.ts, dts, node20
└── src/
    ├── index.ts                              # public surface: runMigrations, MIGRATIONS, pool helpers, TABLES/TRUNCATE_ORDER
    ├── migrations.ts                         # INLINE SQL: 0001_init (tables + indexes), 0002_append_only (triggers)
    ├── migrate.ts                            # runMigrations: idempotent, per-migration transaction + _migrations bookkeeping
    ├── pool.ts                               # createPool / getPool (lazy, DATABASE_URL) / closePool; re-exports Pool, PoolClient
    ├── schema.ts                             # TABLES constants + leaf→root TRUNCATE_ORDER
    ├── bin/
    │   └── db-push.ts                        # CLI: apply migrations against DATABASE_URL || TEST_DATABASE_URL, report applied
    ├── testing/
    │   └── harness.ts                        # hasTestDb, createTestPool, applyMigrations (memoized), resetDatabase (TRUNCATE)
    ├── append-only.invariant.test.ts         # NAMED SAFETY INVARIANT: crdt_ops/audit_log reject UPDATE/DELETE (5 tests)
    └── schema.integration.test.ts            # tables exist, indexes exist, node-by-(workspace,type), bidirectional edge (4 tests)

# Root-level edits made by this feature:
package.json                                  # + devDependency tsx ^4.19.2 (for the db:push CLI)
tsconfig.json                                 # + path alias @novaflow/database/testing → packages/database/src/testing/harness.ts
pnpm-lock.yaml                                # lockfile update for pg / @types/pg / tsx
```

**Structure Decision**: A single library package in the existing Turborepo, with no app/HTTP surface. The
package exposes two entry points — the main runtime surface (`.`) and a test-only surface (`./testing`) so
test code can import the harness without pulling it into production bundles. The migration SQL is the data
model and is colocated in `migrations.ts` as inlined string constants (the deliberate "no `.sql` files /
no ORM" decision). Everything downstream that touches Postgres depends on this package — it is the floor of
the monorepo's data layer.

## Complexity Tracking

One constitutional deviation, and it is the documented one: **raw `pg` + a hand-written inline-SQL
migration runner instead of an ORM**. This is explicitly sanctioned by the constitution's "Deliberate
deviation" clause — the schema is raw-SQL-shaped (`bytea` CRDT ops, `bigserial` op sequence, GIN / partial /
bidirectional-adjacency indexes, and append-only triggers) that an ORM would model awkwardly or not at all,
and the self-host story is simpler without a generated client or migration toolchain. Rejected simpler
alternative: Prisma — rejected because it cannot express the append-only triggers or the GIN/partial/bytea
schema shape natively, would add a generated-client build step to the self-host path, and would still leave
the safety triggers as out-of-band raw SQL. No other deviation; everything else is straightforward library
code.
