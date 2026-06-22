import { Pool } from 'pg';

import { NOVAFLOW_SEARCH_PATH_OPTION } from '../pool';
import { TRUNCATE_ORDER } from '../schema';

/** DB-backed tests skip cleanly when no test database is configured. */
export const hasTestDb = !!process.env.TEST_DATABASE_URL;

export function createTestPool(): Pool {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) throw new Error('TEST_DATABASE_URL is not set');
  // Consolidation (NF-M8): resolve unqualified table names to the `novaflow` schema (then `public`).
  return new Pool({ connectionString, max: 4, options: NOVAFLOW_SEARCH_PATH_OPTION });
}

/**
 * Schema setup is a no-op in the unified workspace: the `novaflow`-schema tables + their non-declarative
 * SQL (triggers, partial/GIN indexes, generated column, CHECK) are created by Prisma — run
 * `DATABASE_URL=<test-db> pnpm --filter @repo/database db:setup` (db push + migrations-extra) against the
 * test database before the DB-backed suites, exactly as Lumen's own @repo/database suites require. The
 * original raw-SQL migration runner (runMigrations) is retired here; Prisma owns the schema (NF-M7).
 */
export async function applyMigrations(_pool: Pool): Promise<void> {
  // intentionally empty — see the doc comment above.
}

/** Reset all rows between cases. TRUNCATE bypasses the append-only row triggers (search_path → novaflow). */
export async function resetDatabase(pool: Pool): Promise<void> {
  await pool.query(`TRUNCATE ${TRUNCATE_ORDER.join(', ')} RESTART IDENTITY CASCADE`);
}
