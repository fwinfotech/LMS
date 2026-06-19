# Tasks: Database Foundation

**Feature ID:** `002-database-foundation` · plan: `specs/002-database-foundation/plan.md`

> Bootstrap/TECH-only slice (no spec.md). Tasks reflect what was actually set up in
> `packages/database` (`@repo/database`). One test task per code task (Art. XX). `[P]` =
> parallelizable (independent files). Build in layer order.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold the `@repo/database` workspace package (`package.json`, `tsconfig.json`,
  `tsconfig.build.json`) extending `@repo/config-typescript`; deps Prisma 7 + `@prisma/adapter-pg` +
  `pg` + `@prisma/client-runtime-utils`; CJS-`dist` build (`prisma generate` → `tsc` → write
  `dist/package.json {type:commonjs}` → copy generated client into `dist/generated`) so NestJS/CJS apps
  can require it.
- [x] T002 [setup] DB scripts: `db:generate`, `db:push`, `db:deploy` (migrate deploy + extra),
  `db:extra`, `db:seed`, and the one-shot `db:setup` (push + extra + seed); Prisma 7 `prisma.config.ts`
  carrying `datasource.url` + pg adapter (connection lives in config, not the schema).

## Phase 2 — Schema & data model
- [x] T010 [schema] Author `prisma/schema.prisma` with the conventions-demonstrating models
  (`Tenant`, `AuditLog`, `ConsentRecord` + the reference models later slices extend) — UUID v7 PKs,
  `created_at`/`updated_at`, nullable `deleted_at`, `tenant_id @db.Uuid`, composite `(tenant_id, …)`
  indexes, snake_case `@map`/`@@map`, plural table names, `version` where needed.
- [x] T011 [schema] Document the conventions in `packages/database/CONVENTIONS.md` (referenced by every
  later `/plan`).
- [x] T012 [schema] Non-declarative layer `prisma/migrations-extra/append_only.sql` (idempotent):
  `lumen_block_mutation()` + BEFORE UPDATE/DELETE triggers on `audit_log` & `consent_record`;
  `consent_purge_safety_delay` CHECK (`purge_after >= created_at + INTERVAL '7 days'`); partial unique
  index `invitation_one_pending_per_email (tenant_id, email) WHERE status='pending'`.
- [x] T013 [schema] Idempotent extra-runner `scripts/apply-extra.ts` wired as `db:extra` (re-running is
  safe).
- [x] T014 [test] Invariant suite `src/append-only.invariant.test.ts` (Art. II): UPDATE/DELETE on
  `audit_log` rejected; UPDATE/DELETE on `consent_record` rejected; safety-delay CHECK rejects a
  back-dated `purge_after`.

## Phase 3 — Domain / base persistence primitives (pure)
- [x] T020 [infra] Pure where-builders in `src/base-repository.ts`: `TenantContext`, `tenantScope`
  (tenant + live rows), `notDeleted`, `tenantScopeWithDeleted` (escape hatch), `softDeletePatch`.
- [x] T021 [test] Unit test `src/base-repository.test.ts` — builders compose
  `{ tenantId, deletedAt: null }`, escape hatch drops the `deletedAt` filter.

## Phase 4 — Infrastructure (adapters / access)
- [x] T030 [infra] `src/client.ts` — pooled `PrismaClient` factory over `@prisma/adapter-pg`;
  `getClient('primary' | 'replica')` (replica → `DATABASE_REPLICA_URL`, falls back to primary when
  unset); `ping()` (`SELECT 1`) readiness probe; `disconnectAll()`.
- [x] T031 [infra] `src/raw-sql.ts` — typed `rawQuery` tagged-template (parameterized, replica-routed)
  + allow-listed `selectForUpdateSkipLocked(table, limit)` (`FOR UPDATE SKIP LOCKED`) for 003/026.
- [x] T032 [test] Integration `src/base-repo.integration.test.ts` (Art. XX): soft-delete sets
  `deleted_at` and the row is excluded from default reads; tenant filter isolates rows across tenants.
- [x] T033 [api] Public surface `src/index.ts` exports base-repository, client, generated client, and
  raw-sql; `package.json` `exports` map exposes `.` and `./testing`.

## Phase 5 — Seed & fixtures
- [x] T040 [infra] Idempotent seed `prisma/seed.ts` (`db:seed`) — upsert the deterministic demo tenant
  (`DEMO_TENANT_ID`); re-running is a no-op.
- [x] T041 [infra] Fixture builders `src/testing/factories.ts` (`DEMO_TENANT_ID`, `makeTenant`,
  `insertAuditLog`) reused by integration tests.

## Phase 6 — Test harness
- [x] T050 [infra] Ephemeral test-DB harness `src/testing/harness.ts` — `TEST_DATABASE_URL`/`hasTestDb`
  gating (suites skip without a DB), `createTestClient()`, `resetDatabase()` (TRUNCATE … RESTART
  IDENTITY CASCADE, bypassing the append-only triggers).
- [x] T051 [infra] `src/testing/index.ts` re-exports the harness + factories under the `./testing`
  subpath so every later feature reuses it (no per-feature DB setup).

## Phase 7 — Wire & verify
- [x] T060 [wire] Build to CJS `dist` consumable by `apps/api` (001) and `apps/worker` (003);
  `.npmrc` `public-hoist-pattern=*prisma*` for Prisma-7-under-pnpm node-require.
- [x] T061 [verify] `pnpm gate` green; DB-backed suites verified against local Postgres
  (`db:setup` then `TEST_DATABASE_URL=… pnpm test:integration` + `test:invariants:gate`).

## Safety invariants (Art. II — in `test:invariants:gate`)
- [x] INV-1 UPDATE on `audit_log` is rejected by the DB trigger.
- [x] INV-2 DELETE on `audit_log` is rejected by the DB trigger.
- [x] INV-3 UPDATE/DELETE on `consent_record` is rejected by the DB trigger.
- [x] INV-4 The safety-delay CHECK rejects a back-dated `purge_after` on `consent_record`.
