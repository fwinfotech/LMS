import type { Pool, PoolClient } from './pool';

/**
 * The minimal query surface shared by {@link Pool} and {@link PoolClient}. Repositories and the
 * audit service accept a `Queryable` executor so a single mutation + its audit append can run on one
 * transaction-scoped client (FR-008) while the existing pool-per-call path is preserved when no
 * executor is supplied (Art. X — the seam is an interface, not a pg dependency leak).
 */
export interface Queryable {
  query: Pool['query'];
}

/**
 * Run `fn` inside one transaction on a single pooled connection: `BEGIN`, then the body, then
 * `COMMIT` on success or `ROLLBACK` on a thrown error (FR-008 atomicity). The same `PoolClient` is
 * passed to `fn` so every statement runs on the one connection — a failed audit append rolls back the
 * mutation it was paired with, and no committed mutation can exist without its entry.
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // A rollback failure must not mask the original error.
    }
    throw err;
  } finally {
    client.release();
  }
}
