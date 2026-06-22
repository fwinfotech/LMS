import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * WHATIF-NO-WRITE (047, FR-009/FR-015, SC-007, US3 AS-3): a what-if (and the schedule read itself)
 * leaves the modeled task's stored `estimate`, the `crdt_ops` row count, and the `audit_log` row
 * count unchanged — the modeled duration is applied in memory only, never persisted.
 */
describe.skipIf(!hasTestDb)('INVARIANT WHATIF-NO-WRITE', () => {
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
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });
  const mk = (ws: string, props: Record<string, unknown>) =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: props } })
      .then((r) => r.json().data.id as string);
  const apiEdge = (ws: string, from: string, to: string) =>
    app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from, to, type: 'depends_on' } });

  const count = async (table: string): Promise<number> =>
    Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM ${table}`)).rows[0]!.c);

  it('a what-if leaves stored estimate, crdt_ops count, and audit_log count unchanged', async () => {
    const ws = await newWs();
    const a = await mk(ws, { title: 'A', estimate: 2 });
    const b = await mk(ws, { title: 'B', estimate: 3 });
    await apiEdge(ws, b, a);

    const opsBefore = await count('crdt_ops');
    const auditBefore = await count('audit_log');
    const storedBefore = (
      await pool.query<{ estimate: number }>(`SELECT (properties->>'estimate')::int AS estimate FROM nodes WHERE id=$1`, [b])
    ).rows[0]!.estimate;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/schedule/whatif',
      headers: h(ws),
      payload: { taskId: b, duration: 99 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.newDuration).toBe(101); // 2 + 99, applied in memory only

    // Also run a plain schedule read to confirm it writes nothing either.
    await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(ws) });

    const storedAfter = (
      await pool.query<{ estimate: number }>(`SELECT (properties->>'estimate')::int AS estimate FROM nodes WHERE id=$1`, [b])
    ).rows[0]!.estimate;

    expect(storedAfter).toBe(storedBefore); // stored duration unchanged
    expect(await count('crdt_ops')).toBe(opsBefore); // no CRDT op
    expect(await count('audit_log')).toBe(auditBefore); // no audit entry
  });
});
