# 002 — Database foundation · BOOTSTRAP `/speckit.plan`

> Stage-0 setup slice. TECH-only, no `/speckit.specify`. Establishes the shared persistence layer
> (`@repo/database`) and the append-only / soft-delete / tenant-aware conventions that every later
> feature inherits. Branch `002-database-foundation`. Depends on `000-monorepo-tooling`.
> Paste the block below into `/speckit.plan`.

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking). This is a foundation
slice: it ships no business feature, only the persistence layer and its conventions/machinery that
features 006+ build on. Honor Article IX (persistence discipline) and Article II (the append-only
audit/consent safety invariants) as the primary drivers.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); all Article-XVII flags on
  (noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitOverride,
  useUnknownInCatchVariables, verbatimModuleSyntax; no any). Build fails on type errors.
- Primary Dependencies: Prisma 7 + @prisma/adapter-pg (pg driver adapter); node-postgres (pg) for raw
  SQL and FOR UPDATE SKIP LOCKED picking; testcontainers (or a docker-compose Postgres) for the
  ephemeral test-DB harness; pino for the migrate/seed CLIs. No NestJS in this package — it is a
  framework-agnostic library consumed by apps/api and apps/worker.
- Storage: PostgreSQL 16 (AWS Mumbai), primary + optional read replica. Schema authored in
  packages/database/prisma/schema.prisma. Prisma owns CRUD/tx/repos/migrations; raw SQL is reserved
  for hot/reporting/row-locking/queue-picking paths (exposed via a typed raw-query helper).
- Testing: Vitest 4 — integration tests against a real ephemeral Postgres (migrations applied per
  run); a focused invariants suite proving append-only + soft-delete behavior; contract tests asserting
  the base-repository tenant filter and soft-delete defaults; no unit-only mocks for DB behavior.
- Target Platform: shared library (packages/database) — no deployable process of its own; consumed by
  apps/api and apps/worker.
- Project Type: SpecKit "monorepo / workspace package" option (Turborepo + pnpm workspaces from 000).
  Backend-only foundation: NO mobile dir; the 4-app monorepo extension is NOT in scope here (UI slices
  004/005 own that). Adds exactly one workspace package: packages/database (@repo/database).
- Performance Goals: migrations + seed for the demo tenant complete in < 30 s on a clean DB; the
  ephemeral test-DB harness provisions a ready, migrated database in < 20 s; base-repository tenant
  filter adds no extra round-trip (single query); SKIP LOCKED picker returns without lock contention
  stalls under concurrent pickers.
- Constraints: append-only enforced in the DB (Art. II/IX) for audit_log + consent_record — triggers
  block UPDATE/DELETE, independent of application code; soft-delete is the default (deleted_at), and
  the base repository excludes soft-deleted rows by default; tenant_id is mandatory on tenant-scoped
  models with tenant-aware composite indexes (Art. IV) and the base repo always filters by tenant;
  Redis is never persistence (Art. VIII — out of scope here); no secrets in code (connection strings
  via env from 000's convention).
- Scale/Scope: design for multi-tenant scale — composite (tenant_id, ...) indexes, partition-ready
  audit_log; one package, the schema conventions doc, the append-only SQL, the base repository, the
  seed/fixtures, and the test harness. No domain entities beyond the conventions-demonstrating models.

Design notes:
- data-model.md — schema conventions (the contract every later model follows):
  - Identifiers: primary keys are UUID v7 (time-ordered) generated in app or DB; expose stable string
    IDs; no integer autoincrement for domain rows.
  - Timestamps: created_at / updated_at (UTC, set by DB default + Prisma @updatedAt) on every model.
  - Soft-delete: nullable deleted_at on every soft-deletable model; "default" = not-deleted; a Prisma
    naming/middleware convention so reads exclude deleted rows unless explicitly included.
  - Tenancy: tenant_id (UUID) on every tenant-scoped model; composite tenant-aware indexes
    (tenant_id, <natural key>) and partial unique indexes scoped to (tenant_id, ...) WHERE
    deleted_at IS NULL.
  - Naming: snake_case columns / table names via @map / @@map; plural table names; consistent FK
    naming.
  - Optimistic concurrency: a version (int) column convention for aggregates that need it.
  - Append-only models: audit_log and consent_record carry created_at + an immutable payload and a
    hash/prev-hash placeholder (hash-chaining itself is owned by 025/009) — here we only guarantee they
    cannot be mutated/deleted.
  - Document the conventions as packages/database/CONVENTIONS.md so every later /plan references it.
- migrations — Prisma migrations under packages/database/prisma/migrations PLUS the non-declarative
  layer at prisma/migrations-extra/append_only.sql, applied after `prisma migrate deploy`:
  - BEFORE UPDATE / BEFORE DELETE triggers on audit_log and consent_record that RAISE EXCEPTION
    (append-only enforced in the DB, not just the app — Art. II/IX).
  - Safety-delay CHECK constraints where a record carries a scheduled-action timestamp (e.g. a purge
    or erasure marker must be >= created_at + the minimum safety window) so destructive lifecycle work
    (026) cannot be back-dated.
  - A documented apply order + an idempotent runner (re-running migrations-extra is safe) wired into
    the migrate CLI and CI.
- infrastructure / base repository pattern (the reusable port-friendly persistence base):
  - A typed BaseRepository<T> exposing find/findMany/create/update/softDelete that (a) always filters
    by tenant_id from an explicit tenant context passed in by the caller — never inferred from the DB
    (Art. IV), (b) excludes deleted_at by default with an explicit includeDeleted escape hatch, and
    (c) keeps transactions short and supports passing a transaction handle for unit-of-work composition.
  - A PrismaClient factory using @prisma/adapter-pg, plus read-replica routing: a getClient(mode:
    'primary' | 'replica') selector so heavy reporting (027) can target the replica while writes and
    read-your-writes go to primary; replica is optional/falls back to primary when unconfigured.
  - A raw-SQL helper for hot/reporting/locking queries and a `selectForUpdateSkipLocked` primitive
    (FOR UPDATE SKIP LOCKED) that the jobs/outbox slice (003) and retention (026) consume — implemented
    here, exercised there.
  - Health probes: a cheap `SELECT 1` ping for the readiness check that apps/api (001) wires up.
- seed + fixtures — an idempotent seed CLI (`pnpm --filter @repo/database db:seed`):
  - Creates a deterministic demo tenant (fixed UUID) and minimal reference rows so later features and
    local/dev demos have a known tenant to run against; re-running the seed is a no-op (upsert),
    never duplicating.
  - Fixture builders (factory helpers) reused by integration tests to assemble tenant-scoped rows.
- test harness — an ephemeral test-DB harness (packages/database/testing):
  - Spins up a throwaway Postgres (testcontainers or compose), applies prisma migrate deploy +
    migrations-extra, exposes a per-suite connection + a truncate/reset-between-tests helper, and tears
    down after. Exported so EVERY later feature's integration tests reuse it (no per-feature DB setup).
  - Provide a Vitest globalSetup/per-suite helper and document usage in quickstart.md.
- observability: structured (pino) logs from migrate/seed CLIs with correlation; emit DB-latency and
  pool-saturation signals via the client factory hooks (Art. XIII) for apps to surface; document the
  query-timeout + slow-query log convention.
- quickstart.md: how to create the local DB, run `db:migrate` (Prisma migrate + migrations-extra),
  `db:seed` the demo tenant, point apps/api + apps/worker at @repo/database, run the integration +
  invariants tests against the ephemeral harness, and verify append-only triggers reject an UPDATE/
  DELETE on audit_log/consent_record.

Tests this slice ships (Art. XX — enumerate):
- Integration: migrations + migrations-extra apply cleanly on a fresh DB; base repository filters by
  tenant and excludes soft-deleted rows by default; soft-delete sets deleted_at and hides the row;
  read-replica selector routes correctly (and falls back when unconfigured); SKIP LOCKED picker
  hands disjoint rows to concurrent pickers.
- Invariants (feed test:invariants:gate, Art. II): UPDATE on audit_log is rejected; DELETE on
  audit_log is rejected; UPDATE/DELETE on consent_record is rejected; safety-delay CHECK rejects a
  back-dated destructive timestamp. (These prove "audit & consent records are append-only".)
- Contract: schema conventions are present on a representative model (tenant_id + tenant-aware index,
  created_at/updated_at, deleted_at, UUID v7 PK); seed is idempotent (second run produces no new rows).
- Async: the SKIP LOCKED primitive is contention-safe under concurrent access (idempotent picking).

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate
the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance
check at both gates.
```
