/**
 * NAMED SAFETY INVARIANT — DASHBOARDS-SHARE-SCOPE (049 SC-005, FR-020, edge case "permission downgrade
 * after share"). A shared dashboard's widget results are intersected with the VIEWER's permitted set via
 * ShareScope: a node the viewer cannot see never appears in `visibleViewIds`, including after a
 * post-share permission downgrade. DB-backed; skips cleanly without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('INVARIANT DASHBOARDS-SHARE-SCOPE: a shared dashboard never leaks unviewable nodes', () => {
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
  const h = (ws: string, acct: string, role = 'member') => ({
    'x-account-id': acct,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const setup = async (ws: string) => {
    const view = (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws, 'owner'),
        payload: { type: 'View', properties: { name: 'V', collection: 'tasks', query: 'tasks()' } },
      })
    ).json().data.id as string;
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws, 'owner'), payload: { title: 'S' } })
    ).json().data;
    await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/widgets`,
      headers: h(ws, 'owner'),
      payload: { kind: 'saved-view', sourceRef: view },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/share`,
      headers: h(ws, 'owner'),
      payload: { recipient: 'viewer' },
    });
    return { view, dash };
  };

  it('a member viewer sees the shared view; a downgraded (guest) viewer sees none', async () => {
    const ws = await newWs();
    const { view, dash } = await setup(ws);

    // As a member viewer with the share grant: the view node is in the intersected visible set.
    const asMember = await app.inject({
      method: 'GET',
      url: `/v1/dashboards/${dash.id}/resolve`,
      headers: h(ws, 'viewer', 'member'),
    });
    expect(asMember.statusCode).toBe(200);
    expect(asMember.json().data.readOnly).toBe(true);
    expect(asMember.json().data.visibleViewIds).toContain(view);

    // After a permission downgrade to guest (no readable scope), the same widget's node drops out —
    // a guest cannot read workspace nodes, so the intersection is empty (FR-020).
    const asGuest = await app.inject({
      method: 'GET',
      url: `/v1/dashboards/${dash.id}/resolve`,
      headers: h(ws, 'viewer', 'guest'),
    });
    expect(asGuest.statusCode).toBe(200);
    expect(asGuest.json().data.visibleViewIds).not.toContain(view);
    expect(asGuest.json().data.visibleViewIds).toEqual([]);
  });
});
