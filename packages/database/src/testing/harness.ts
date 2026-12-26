import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/client';

/**
 * Ephemeral test-DB harness (Art. XX). DB-backed tests opt in via TEST_DATABASE_URL (set by CI's
 * Postgres service / a local docker Postgres). When unset, suites skip — `describe.skipIf(!hasTestDb)`.
 * Schema is provisioned out-of-band by `db:setup` (migrate deploy + migrations-extra) before tests run.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasTestDb = typeof TEST_DATABASE_URL === 'string' && TEST_DATABASE_URL.length > 0;

export const createTestClient = (): PrismaClient =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL ?? '' }) });

/**
 * Reset between tests. Every base table in the `public` schema is TRUNCATEd — the list is discovered from
 * `information_schema`, NOT hand-curated, so a newly added table is reset automatically (a hand-curated
 * list drifts and leaks rows across test files). TRUNCATE bypasses the append-only BEFORE UPDATE/DELETE
 * triggers; CASCADE handles FKs, RESTART IDENTITY resets sequences.
 */
export const resetDatabase = async (client: PrismaClient): Promise<void> => {
  const tables = await client.$queryRawUnsafe<Array<{ schema: string; name: string }>>(
    `SELECT table_schema AS schema, table_name AS name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
        AND table_name <> '_prisma_migrations'`,
  );
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.schema}"."${t.name}"`).join(', ');
  await client.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
};
