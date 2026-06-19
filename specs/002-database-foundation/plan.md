# Implementation Plan: Database Foundation

**Feature ID:** `002-database-foundation`
**Inputs:** `speckit-prompts/bootstrap/002-database-foundation.plan.md` · spec: **none — bootstrap/TECH-only slice**
**Area:** infra · **Kind:** bootstrap · **Status:** Implemented · **Depends on:** `000-monorepo-tooling`

> **No `spec.md` for this slice.** This is a Stage-0 foundation (TECH-only, no `/speckit.specify`). It
> ships no business feature — only the shared persistence layer (`@repo/database`) and the
> append-only / soft-delete / tenant-aware conventions that every later feature (006+) inherits.
> Implement per `.specify/memory/constitution.md`. The Constitution Check ran before Phase 0 research
> and was re-checked after Phase 1 design (see below). Primary drivers: **Article IX** (persistence
> discipline) and **Article II** (append-only audit/consent safety invariants).

## Technical Context (all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); all Article-XVII flags on
  (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
  `useUnknownInCatchVariables`, `verbatimModuleSyntax`; no `any`). Build fails on type errors.
- **Primary Dependencies:** Prisma 7 + `@prisma/adapter-pg` (pg driver adapter); `node-postgres` (`pg`)
  for raw SQL and `FOR UPDATE SKIP LOCKED` picking; `@prisma/client-runtime-utils` (Prisma-7-under-pnpm
  runtime); `tsx` for the migrate/seed/extra CLIs. **No NestJS in this package** — it is a
  framework-agnostic library consumed by `apps/api` and `apps/worker`.
- **Storage:** PostgreSQL 16 (AWS Mumbai target), primary + optional read replica. Schema authored in
  `packages/database/prisma/schema.prisma`. Prisma owns CRUD/tx/repos/migrations; raw SQL is reserved
  for hot/reporting/row-locking/queue-picking paths (typed `rawQuery` / `selectForUpdateSkipLocked`).
- **Testing:** Vitest 4 — integration tests against a real Postgres (provisioned by `db:setup`); a
  focused invariants suite proving append-only + soft-delete + safety-delay; contract tests asserting
  the base where-builder tenant filter and soft-delete defaults. DB-backed suites gate on
  `TEST_DATABASE_URL` and **skip** when unset (default gate stays green without a DB).
- **Target Platform:** shared library (`packages/database`) — no deployable process of its own;
  consumed by `apps/api` and `apps/worker`.
- **Project Type:** SpecKit monorepo / workspace package (Turborepo + pnpm workspaces from 000).
  Backend-only foundation: NO mobile dir; the 4-app monorepo extension is out of scope (UI slices
  004/005). Adds exactly one workspace package: `packages/database` (`@repo/database`).
- **Performance Goals:** migrations + seed for the demo tenant complete in < 30 s on a clean DB; the
  test-DB provisioning is ready/migrated in < 20 s; the base-repository tenant filter adds no extra
  round-trip (single query); the SKIP LOCKED picker returns without lock-contention stalls under
  concurrent pickers.
- **Constraints:** append-only enforced **in the DB** (Art. II/IX) for `audit_log` + `consent_record`
  (BEFORE UPDATE/DELETE triggers `RAISE EXCEPTION`, independent of app code); soft-delete is the
  default (`deleted_at`), reads exclude soft-deleted rows by default; `tenant_id` is mandatory on
  tenant-scoped models with tenant-aware composite indexes (Art. IV), tenant identity is always passed
  explicitly from the application layer (never inferred from the DB); Redis is never persistence
  (Art. VIII, out of scope); no secrets in code (connection string via env from 000's convention).
- **Scale/Scope:** designed for multi-tenant scale — composite `(tenant_id, …)` indexes, partition-ready
  `audit_log`; one package: the schema conventions doc, the append-only SQL, the where-builders, the
  client factory + raw-SQL helpers, the seed/fixtures, and the test harness. No domain entities beyond
  the conventions-demonstrating models.

## Constitution Check

- [x] **Gate 1 (pre-research):** no violations. Article IX (Prisma-owned schema/migrations, raw SQL
  reserved for hot/locking paths) and Article II (DB-enforced append-only) are the design's load-bearing
  invariants; no deviation needed.
- [x] **Gate 2 (post-design):** re-checked. One inherited deviation is acknowledged (see Complexity
  Tracking) — schema is managed via `prisma db push` + idempotent `migrations-extra` rather than a
  formal `prisma/migrations` history; this is a documented follow-up, not a new constitution violation.

## Design notes

- **data-model.md (schema conventions — `CONVENTIONS.md`):** the contract every later model follows —
  UUID v7 PKs (`@default(uuid(7)) @db.Uuid`, app-generated, no integer autoincrement); UTC
  `created_at`/`updated_at`; nullable `deleted_at` soft-delete (default = not-deleted); mandatory
  `tenant_id @db.Uuid` + composite `(tenant_id, …)` indexes and partial unique indexes scoped to live
  rows; snake_case columns/tables via `@map`/`@@map`, plural table names; `version Int` for optimistic
  concurrency where needed; append-only `audit_log` + `consent_record` (immutable, `hash`/`prev_hash`
  placeholders — hash-chaining owned by 025/009). Conventions live at
  `packages/database/CONVENTIONS.md` so every later `/plan` references it.
- **migrations:** declarative Prisma schema in `prisma/schema.prisma` PLUS a non-declarative layer at
  `prisma/migrations-extra/append_only.sql`, applied after the schema is synced (idempotent runner
  `scripts/apply-extra.ts`, wired as `db:extra`). The extra layer: BEFORE UPDATE/BEFORE DELETE triggers
  on `audit_log` + `consent_record` (`lumen_block_mutation()` → `RAISE EXCEPTION`); a safety-delay CHECK
  (`consent_purge_safety_delay`: `purge_after >= created_at + INTERVAL '7 days'`); a partial unique index
  for one pending invitation per `(tenant_id, email)`. Documented apply order in `CONVENTIONS.md`.
- **infrastructure / base persistence:** pure where-builders in `src/base-repository.ts`
  (`tenantScope` = filter to tenant + live rows; `notDeleted`; `tenantScopeWithDeleted` escape hatch;
  `softDeletePatch`) that concrete per-feature repos compose with a Prisma delegate — tenant `TenantContext`
  passed explicitly by the caller (Art. IV). A pooled `PrismaClient` factory (`src/client.ts`) using
  `@prisma/adapter-pg` with `getClient(mode: 'primary' | 'replica')` (replica routes to
  `DATABASE_REPLICA_URL`, falls back to primary when unset) + a cheap `ping()` (`SELECT 1`) readiness
  probe. A raw-SQL helper (`src/raw-sql.ts`): typed `rawQuery` tagged-template (parameterized) and the
  allow-listed `selectForUpdateSkipLocked` primitive (`FOR UPDATE SKIP LOCKED`) consumed by 003 (outbox)
  and 026 (retention).
- **seed + fixtures:** idempotent seed CLI (`db:seed` → `prisma/seed.ts`) upserts a deterministic demo
  tenant (fixed UUID `DEMO_TENANT_ID`); re-running is a no-op. Fixture builders
  (`src/testing/factories.ts` — `makeTenant`, `insertAuditLog`) reused by integration tests.
- **test harness (`src/testing/`):** `createTestClient()` + `resetDatabase()` (TRUNCATE … RESTART
  IDENTITY CASCADE, which bypasses the append-only triggers) + `hasTestDb`/`TEST_DATABASE_URL` gating;
  schema provisioned out-of-band by `db:setup`. Exported via the `./testing` subpath so EVERY later
  feature's integration tests reuse it (no per-feature DB setup).
- **observability:** structured logging from the migrate/seed/extra CLIs; client-factory hooks for
  DB-latency / pool signals (Art. XIII) surfaced by apps; `ping()` feeds `apps/api` readiness.
- **quickstart.md:** create the local DB, `db:setup` (push + `append_only.sql` + seed), point apps at
  `@repo/database`, run integration + invariants against the DB, verify the triggers reject
  UPDATE/DELETE on `audit_log` / `consent_record`.

## Tests this slice ships (Art. XX)

- **Integration:** schema syncs cleanly + `migrations-extra` apply; base where-builders filter by tenant
  and exclude soft-deleted rows by default; soft-delete sets `deleted_at` and hides the row.
- **Invariants (`test:invariants:gate`, Art. II):** UPDATE on `audit_log` rejected; DELETE on
  `audit_log` rejected; UPDATE/DELETE on `consent_record` rejected; safety-delay CHECK rejects a
  back-dated `purge_after`.
- **Contract/unit:** the where-builders compose the expected `{ tenantId, deletedAt: null }` (pure unit
  test); seed is idempotent (second run produces no new rows).

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Schema synced via `prisma db push` + idempotent `migrations-extra` rather than a formal `prisma/migrations` history (inferred from `package.json` `db:setup`/`db:push` + memory). | Pre-1.0 schema churns rapidly across 006–032; `db push` keeps the dev/CI loop fast and the test harness simple. | A full `prisma migrate` history per slice was deferred (documented follow-up), not rejected on merit — it adds migration-authoring overhead with no behavioral gain at this stage. |
| Non-declarative DB objects (triggers, CHECK, partial unique index) live in `migrations-extra/*.sql`. | Triggers / partial-unique-`WHERE` / CHECKs are not expressible in the Prisma schema, and Art. II requires them enforced in the DB. | Enforcing append-only only in app code was rejected — it must hold independent of application code. |
