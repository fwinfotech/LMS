import type { Pool } from 'pg';

import { MIGRATIONS } from './migrations';

/**
 * Apply any not-yet-recorded migrations in order, each in its own transaction.
 * Idempotent: re-running applies nothing. Returns the names actually applied.
 */
export async function runMigrations(pool: Pool): Promise<string[]> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );

  const applied: string[] = [];
  for (const migration of MIGRATIONS) {
    const { rowCount } = await pool.query('SELECT 1 FROM _migrations WHERE name = $1', [
      migration.name,
    ]);
    if (rowCount) continue;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration.sql);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [migration.name]);
      await client.query('COMMIT');
      applied.push(migration.name);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}
