# Quickstart: Database Foundation

**Feature ID:** `002-database-foundation` · package: `packages/database` (`@repo/database`)

How to provision, run, and verify the shared persistence layer. Backend-only; no deployable process of
its own (consumed by `apps/api` and `apps/worker`).

## Prerequisites

- Node 24 + pnpm (from 000); deps installed (`pnpm install` at the repo root).
- A local PostgreSQL 16+ (e.g. Postgres.app on `localhost:5432`). Set a connection string:

```bash
export DATABASE_URL="postgresql://<user>@localhost:5432/lumen_dev"
# Postgres.app binaries are not on PATH by default:
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
createdb -h localhost -U <user> lumen_dev   # once
```

## Provision the schema + demo data

```bash
# One-shot: sync schema (db push) + apply append_only.sql (triggers/CHECK/partial index) + seed demo tenant
DATABASE_URL="$DATABASE_URL" pnpm --filter @repo/database db:setup
```

Individual steps if you prefer: `db:push` (schema) → `db:extra` (idempotent `migrations-extra`) →
`db:seed` (idempotent demo tenant). `db:deploy` runs `prisma migrate deploy` + `db:extra` for
prod-style flows.

## Consume from an app

```ts
import { getClient, ping, tenantScope, selectForUpdateSkipLocked } from '@repo/database';

const db = getClient('primary');                  // or 'replica' (falls back to primary if unset)
const ok = await ping();                           // SELECT 1 readiness probe (apps/api /readiness)
const where = tenantScope({ tenantId }, { /* … */ }); // { …, tenantId, deletedAt: null }
```

Test fixtures + harness come from the `./testing` subpath:

```ts
import { createTestClient, resetDatabase, makeTenant, DEMO_TENANT_ID } from '@repo/database/testing';
```

## Run the tests

DB-backed suites gate on `TEST_DATABASE_URL` and **skip** when unset (the default gate stays green
without a DB). To run them for real:

```bash
DB_URL="postgresql://<user>@localhost:5432/lumen_test"
createdb -h localhost -U <user> lumen_test
DATABASE_URL="$DB_URL" pnpm --filter @repo/database db:setup
TEST_DATABASE_URL="$DB_URL" pnpm test:integration       # soft-delete + tenant isolation
TEST_DATABASE_URL="$DB_URL" pnpm test:invariants:gate    # append-only triggers + safety-delay CHECK
```

## Verify the append-only invariant (Art. II)

Against the provisioned DB, these MUST be rejected by the database (independent of app code):

```sql
UPDATE audit_log      SET action = 'x' WHERE id = '<id>';   -- ERROR: append-only … not permitted
DELETE FROM audit_log WHERE id = '<id>';                    -- ERROR: append-only … not permitted
UPDATE consent_record SET subject_id = '…' WHERE id='<id>'; -- ERROR: append-only … not permitted
-- back-dated purge is rejected by the safety-delay CHECK (purge_after >= created_at + 7 days)
```

The full package gate (`pnpm gate`: typecheck + lint + build + unit + integration + invariants) is
green.
