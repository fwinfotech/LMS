# Contracts: Database Foundation

**Feature ID:** `002-database-foundation`

This is a library, not an HTTP service — there are no REST routes / OpenAPI. The "contract" is the
public TypeScript surface of `@repo/database` and the schema conventions every later model must follow.
Source of truth: `packages/database/CONVENTIONS.md` + `packages/database/src/index.ts`.

## Public exports (`@repo/database`)

- `getClient(mode: 'primary' | 'replica' = 'primary'): PrismaClient` — pooled client; `replica` →
  `DATABASE_REPLICA_URL`, falls back to primary when unset.
- `ping(client?): Promise<boolean>` — `SELECT 1` readiness probe.
- `disconnectAll(): Promise<void>`.
- `tenantScope(ctx, where?)` → `where & { tenantId, deletedAt: null }` (tenant + live rows).
- `notDeleted(where?)` → `where & { deletedAt: null }` (non-tenant models).
- `tenantScopeWithDeleted(ctx, where?)` → `where & { tenantId }` (escape hatch, includes deleted).
- `softDeletePatch(now): { deletedAt }`.
- `TenantContext` (`{ tenantId: string }`), `DbMode`.
- `rawQuery<T>(strings, ...values): Promise<T[]>` — parameterized, replica-routed raw query.
- `selectForUpdateSkipLocked<T>(table, limit, client?): Promise<T[]>` — allow-listed
  (`outbox_event`, `processed_message`, `scheduler_run`); throws on a non-allow-listed table.
- The generated Prisma client (`./generated/client`).

## Public exports (`@repo/database/testing`)

- `TEST_DATABASE_URL`, `hasTestDb` — DB-gating flags (suites skip when unset).
- `createTestClient(): PrismaClient`, `resetDatabase(client): Promise<void>` (TRUNCATE … RESTART
  IDENTITY CASCADE).
- `DEMO_TENANT_ID`, `makeTenant(client, overrides?)`, `insertAuditLog(client, action, tenantId?)`.

## Schema conventions (the contract every later model follows)

| Concern | Convention |
|---|---|
| Primary key | `id String @id @default(uuid(7)) @db.Uuid` (UUID v7, app-generated; no autoincrement) |
| Timestamps | `created_at` (`@default(now())`) + `updated_at` (`@updatedAt`), UTC |
| Soft-delete | `deleted_at DateTime? @map("deleted_at")`; default reads exclude it |
| Tenancy | `tenant_id String @db.Uuid` + composite `@@index([tenantId, …])`; tenant passed explicitly |
| Naming | snake_case `@map`/`@@map`; plural table names |
| Concurrency | `version Int @default(0)` on aggregates that need it |
| Append-only | `audit_log`, `consent_record`: UPDATE/DELETE blocked by DB triggers; `hash`/`prev_hash` placeholders |

## Non-declarative DB contract (`prisma/migrations-extra/append_only.sql`, idempotent)

- `lumen_block_mutation()` + BEFORE UPDATE/DELETE triggers on `audit_log` and `consent_record`
  (`RAISE EXCEPTION … ERRCODE='check_violation'`).
- `consent_purge_safety_delay` CHECK: `purge_after IS NULL OR purge_after >= created_at + INTERVAL '7 days'`.
- `invitation_one_pending_per_email`: partial unique `(tenant_id, email) WHERE status='pending'`.
