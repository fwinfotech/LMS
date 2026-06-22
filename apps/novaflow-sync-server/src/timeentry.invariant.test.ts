import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * Named safety invariants for TimeEntry (054, T013):
 *  - INV-REPLAY-ONCE (SC-003, Art. VI): replaying a create with the SAME Idempotency-Key yields exactly
 *    one TimeEntry node — offline/retry replay can never duplicate logged time.
 *  - INV-TENANT-ISO write side (SC-006, Art. II): a TimeEntry created in workspace A is unreachable from
 *    workspace B — zero cross-workspace leakage on read or aggregation.
 * DB-backed; skips cleanly without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('TimeEntry safety invariants', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': 'u1', 'x-workspace-id': ws, 'x-role': 'member' });
  const entry = {
    startedAt: '2026-06-20T09:00:00.000Z',
    endedAt: '2026-06-20T09:25:00.000Z',
    durationSeconds: 1500,
    source: 'focus',
  };
  const create = (ws: string, key: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { ...h(ws), 'idempotency-key': key },
      payload: { type: 'TimeEntry', properties: entry },
    });

  it('INV-REPLAY-ONCE: replaying the same Idempotency-Key yields exactly one TimeEntry', async () => {
    const ws = await newWs();
    const first = await create(ws, 'replay-1');
    expect(first.statusCode).toBe(201);
    const firstId = first.json().data.id as string;

    // Replay the identical create several times with the SAME key.
    for (let i = 0; i < 5; i += 1) {
      const replay = await create(ws, 'replay-1');
      expect(replay.json().data.id).toBe(firstId); // same node returned, never a new one
    }
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM nodes WHERE type='TimeEntry' AND workspace_id=$1`, [ws]);
    expect(rows[0]).toMatchObject({ n: 1 }); // exactly one (0 duplicates) across 100% of replays
  });

  it('INV-TENANT-ISO: a TimeEntry in workspace A is unreachable from workspace B', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const inA = await create(wsA, 'iso-A');
    const idA = inA.json().data.id as string;

    // Direct read of A's entry from B → 404 (not even existence is confirmed).
    expect((await app.inject({ method: 'GET', url: `/v1/nodes/${idA}`, headers: h(wsB) })).statusCode).toBe(404);

    // Aggregation surface: B's tracked_for edges never include A's entry.
    const edgesB = (await app.inject({ method: 'GET', url: '/v1/edges?type=tracked_for', headers: h(wsB) })).json().data as unknown[];
    expect(edgesB).toEqual([]);

    // And the DB confirms the node is scoped to A only.
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM nodes WHERE id=$1 AND workspace_id=$2`, [idA, wsB]);
    expect(rows[0]).toMatchObject({ n: 0 });
  });
});
