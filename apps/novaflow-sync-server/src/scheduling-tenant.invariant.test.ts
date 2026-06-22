import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * SCHEDULE-TENANT-ISOLATION (047, FR-007, SC-005, US1 AS-4): a schedule computed for workspace W
 * reads 0 nodes/edges from another workspace W2 — even with a stray cross-workspace `depends_on`
 * edge planted directly across the tenant boundary, the engine never pulls in a foreign task.
 */
describe.skipIf(!hasTestDb)('INVARIANT SCHEDULE-TENANT-ISOLATION', () => {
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
  // A cross-workspace edge inserted directly (the API refuses to create one).
  const rawEdge = (ws: string, from: string, to: string) =>
    pool.query(
      `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
       VALUES (gen_random_uuid(), $1, $2, $3, 'depends_on', '{}'::jsonb)`,
      [ws, from, to],
    );

  it('a schedule for W reads only W tasks/edges; a foreign task/edge never contributes', async () => {
    const w = await newWs();
    const w2 = await newWs();

    // W: A(2)→B(3) [B depends_on A] => duration 5, critical [A,B].
    const a = await mk(w, { title: 'A', estimate: 2 });
    const b = await mk(w, { title: 'B', estimate: 3 });
    await apiEdge(w, b, a);

    // W2: a fat task that would dominate the duration if it ever leaked in.
    const foreign = await mk(w2, { title: 'foreign', estimate: 1000 });
    // Plant a stray cross-workspace edge in W2 referencing W's task id.
    await rawEdge(w2, foreign, a);
    // And one stored under W referencing the foreign task id (still must be ignored: foreign not a W task).
    await rawEdge(w, foreign, b);

    const res = await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(w) });
    expect(res.statusCode).toBe(200);
    const data = res.json().data as { duration: number; criticalPath: string[]; tasks: Array<{ id: string }> };

    // The 1000-day foreign task never inflates W's duration.
    expect(data.duration).toBe(5);
    expect(data.criticalPath).toEqual([a, b]);
    // Exactly W's two tasks; the foreign task id is absent.
    expect(data.tasks.map((t) => t.id).sort()).toEqual([a, b].sort());
    expect(data.tasks.some((t) => t.id === foreign)).toBe(false);

    // W2's own schedule sees only its own task.
    const res2 = await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(w2) });
    const data2 = res2.json().data as { tasks: Array<{ id: string }> };
    expect(data2.tasks.map((t) => t.id)).toEqual([foreign]);
  });
});
