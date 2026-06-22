import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Pool } from './pool';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from './testing/harness';
import { withTransaction } from './tx';

describe.skipIf(!hasTestDb)('withTransaction (integration)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  it('commits all statements on success', async () => {
    const ws = await newWs();
    await withTransaction(pool, async (client) => {
      await client.query(
        `INSERT INTO nodes (id, workspace_id, type, properties) VALUES (gen_random_uuid(), $1, 'Task', '{}'::jsonb)`,
        [ws],
      );
      await client.query(
        `INSERT INTO nodes (id, workspace_id, type, properties) VALUES (gen_random_uuid(), $1, 'Task', '{}'::jsonb)`,
        [ws],
      );
    });
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM nodes WHERE workspace_id = $1`,
      [ws],
    );
    expect(Number(rows[0]!.n)).toBe(2);
  });

  it('rolls back every statement when the body throws', async () => {
    const ws = await newWs();
    await expect(
      withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO nodes (id, workspace_id, type, properties) VALUES (gen_random_uuid(), $1, 'Task', '{}'::jsonb)`,
          [ws],
        );
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM nodes WHERE workspace_id = $1`,
      [ws],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('runs all statements on one connection (the client sees its own uncommitted rows)', async () => {
    const ws = await newWs();
    const seen = await withTransaction(pool, async (client) => {
      await client.query(
        `INSERT INTO nodes (id, workspace_id, type, properties) VALUES (gen_random_uuid(), $1, 'Task', '{}'::jsonb)`,
        [ws],
      );
      // Same connection ⇒ the not-yet-committed row is visible inside the txn.
      const r = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM nodes WHERE workspace_id = $1`,
        [ws],
      );
      return Number(r.rows[0]!.n);
    });
    expect(seen).toBe(1);
  });
});
