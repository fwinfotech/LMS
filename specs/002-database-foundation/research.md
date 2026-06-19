# Research: Database Foundation

**Feature ID:** `002-database-foundation` · plan: `specs/002-database-foundation/plan.md`

Key setup decisions and rationale for the shared persistence layer (`@repo/database`). Bootstrap/TECH
slice — no business requirements; decisions are grounded in the plan input and the implementation.

## Decisions

- **Prisma 7 + `@prisma/adapter-pg` (driver adapter), not the legacy engine.** Prisma owns CRUD / tx /
  repos / migrations; `pg` powers raw SQL and row-locking. Connection lives in `prisma.config.ts`
  (`datasource.url` + pg adapter) — a Prisma 7 change — not in `schema.prisma`.
- **Framework-agnostic library, no NestJS.** `@repo/database` is consumed by both `apps/api` and
  `apps/worker`; keeping NestJS out avoids coupling persistence to one app/runtime.
- **Append-only enforced in the DB (Art. II/IX), not just app code.** `migrations-extra/append_only.sql`
  installs `lumen_block_mutation()` + BEFORE UPDATE/DELETE triggers on `audit_log` & `consent_record`
  that `RAISE EXCEPTION`. This holds regardless of which app writes — the safety property cannot be
  bypassed by a buggy caller. Withdrawal/correction is a NEW record, never a mutation.
- **Non-declarative DB objects live in `migrations-extra/*.sql`.** Triggers, the `purge_after` safety
  CHECK, and the partial unique index (`WHERE status='pending'`) are not expressible in the Prisma
  schema, so they live in an idempotent SQL file applied after the schema syncs (`db:extra`).
- **Schema synced via `prisma db push` + `db:extra` (no formal migration history yet) (inferred from
  `package.json` `db:setup`/`db:push`).** Pre-1.0 schema churns across 006–032; `db push` keeps the
  dev/CI loop fast. A formal `prisma/migrations` history is a documented follow-up.
- **Soft-delete is the default; pure where-builders, not Prisma middleware.** `src/base-repository.ts`
  exposes `tenantScope` / `notDeleted` / `tenantScopeWithDeleted` / `softDeletePatch` — small, pure,
  unit-testable functions composed by each feature's concrete repo. Chosen over global middleware so the
  filter is explicit and the `includeDeleted` escape hatch is visible at the call site.
- **Tenant identity passed explicitly, never inferred from the DB (Art. IV).** Callers pass a
  `TenantContext`; the builder injects `{ tenantId, deletedAt: null }` into the `where`, adding no extra
  round-trip.
- **Read-replica routing with primary fallback.** `getClient('replica')` targets `DATABASE_REPLICA_URL`
  for heavy reporting (027) and falls back to primary when unconfigured, so read-your-writes stay on
  primary and the package works in single-DB dev.
- **`FOR UPDATE SKIP LOCKED` primitive lives here, exercised elsewhere.**
  `selectForUpdateSkipLocked(table, limit)` with an **allow-list** of pickable tables (`outbox_event`,
  `processed_message`, `scheduler_run`) — identifiers can't be parameterized, so the table is allow-listed
  while the limit is bound. Consumed by 003 (jobs/outbox) and 026 (retention).
- **Test harness gated on `TEST_DATABASE_URL`, suites skip without it.** Keeps the default `pnpm gate`
  green on machines/CI without a Postgres; `resetDatabase()` uses `TRUNCATE … RESTART IDENTITY CASCADE`,
  which bypasses the append-only BEFORE triggers (DELETE is blocked, TRUNCATE is not). The plan's
  testcontainers/compose option was realized as out-of-band provisioning via `db:setup` (inferred).
- **Idempotent seed via upsert.** A deterministic demo tenant (fixed `DEMO_TENANT_ID`) so dev/demos have
  a known org; re-running `db:seed` never duplicates.
- **CJS `dist` build for app consumption.** Builds to CommonJS `dist` (write `dist/package.json
  {type:commonjs}`, copy the generated Prisma client into `dist/generated`) + `.npmrc`
  `public-hoist-pattern=*prisma*` so NestJS/CJS apps can `require()` it under pnpm + Prisma 7.

## Open questions / follow-ups

- Formal `prisma/migrations` history (currently `db push`).
- Testcontainers-driven ephemeral provisioning vs. the current out-of-band `db:setup` (inferred).
- `audit_log` partitioning is index-/partition-ready but not yet partitioned.
- DB-latency / pool-saturation observability hooks (Art. XIII) are conventions to be surfaced by apps.
