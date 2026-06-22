import { Pool } from 'pg';

import { runMigrations } from '../migrate';
import { TRUNCATE_ORDER } from '../schema';

/** DB-backed tests skip cleanly when no test database is configured. */
export const hasTestDb = !!process.env.TEST_DATABASE_URL;

export function createTestPool(): Pool {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) throw new Error('TEST_DATABASE_URL is not set');
  return new Pool({ connectionString, max: 4 });
}

let migrated = false;

/** Apply the schema once per process against the test DB. */
export async function applyMigrations(pool: Pool): Promise<void> {
  if (migrated) return;
  await runMigrations(pool);
  migrated = true;
}

/** Reset all rows between cases. TRUNCATE bypasses the append-only row triggers. */
export async function resetDatabase(pool: Pool): Promise<void> {
  await pool.query(`TRUNCATE ${TRUNCATE_ORDER.join(', ')} RESTART IDENTITY CASCADE`);
}
