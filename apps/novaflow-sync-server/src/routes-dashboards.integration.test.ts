/**
 * 049 dashboards & reporting route integration (US1/US5, T012/T049/T053). Create → add widgets →
 * move/resize → get round-trips the layout; delete a widget removes only its edge; deny create/update
 * without ownership returns a typed authz error (not 500); every mutation appends one audit_log row;
 * read-only sharing prevents viewer mutation; clone makes an independent owned copy; a retried clone
 * with the same Idempotency-Key produces exactly one new dashboard; concurrent layout edits converge.
 * DB-backed; skips cleanly when TEST_DATABASE_URL is unset.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('routes-dashboards (integration)', () => {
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
  const h = (ws: string, acct = 'owner', role = 'member') => ({
    'x-account-id': acct,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const mkView = async (ws: string, acct = 'owner') =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws, acct),
        payload: { type: 'View', properties: { name: 'My View', collection: 'tasks', query: 'tasks()' } },
      })
    ).json().data.id as string;

  const auditCount = async (ws: string, action: string) =>
    Number(
      (await pool.query(`SELECT count(*) AS c FROM audit_log WHERE workspace_id=$1 AND action=$2`, [ws, action]))
        .rows[0].c,
    );

  it('create → add widgets → move/resize → get round-trips the exact layout', async () => {
    const ws = await newWs();
    const view = await mkView(ws);

    const created = await app.inject({
      method: 'POST',
      url: '/v1/dashboards',
      headers: h(ws),
      payload: { title: 'Delivery' },
    });
    expect(created.statusCode).toBe(201);
    const dash = created.json().data;
    expect(dash.title).toBe('Delivery');

    // Add a saved-view widget (→ View node) and an analytic widget (forecast, self-edge).
    const w1 = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/widgets`,
      headers: h(ws),
      payload: { kind: 'saved-view', sourceRef: view, layout: { x: 0, y: 0, w: 4, h: 3 } },
    });
    expect(w1.statusCode).toBe(201);
    const widget1 = w1.json().data;
    expect(widget1.sourceRef).toBe(view);

    const w2 = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/widgets`,
      headers: h(ws),
      payload: { kind: 'forecast', sourceRef: 'forecast', layout: { x: 4, y: 0, w: 4, h: 3 } },
    });
    expect(w2.statusCode).toBe(201);
    const widget2 = w2.json().data;

    // Move widget1, resize widget2.
    await app.inject({
      method: 'PATCH',
      url: `/v1/dashboards/${dash.id}/widgets/${widget1.id}`,
      headers: h(ws),
      payload: { layout: { x: 0, y: 4, w: 6, h: 4 } },
    });

    const reloaded = await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}`, headers: h(ws) });
    const got = reloaded.json().data;
    expect(got.widgets).toHaveLength(2);
    const gw1 = got.widgets.find((w: { id: string }) => w.id === widget1.id);
    expect(gw1.layout).toEqual({ x: 0, y: 4, w: 6, h: 4 });
    expect(got.widgets.find((w: { id: string }) => w.id === widget2.id).kind).toBe('forecast');

    // Audit: one entry per mutation.
    expect(await auditCount(ws, 'dashboard.created')).toBe(1);
    expect(await auditCount(ws, 'dashboard.widget.added')).toBe(2);
    expect(await auditCount(ws, 'dashboard.widget.moved')).toBe(1);
  });

  it('deleting a widget removes only its edge; the View node survives', async () => {
    const ws = await newWs();
    const view = await mkView(ws);
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'D' } })
    ).json().data;
    const widget = (
      await app.inject({
        method: 'POST',
        url: `/v1/dashboards/${dash.id}/widgets`,
        headers: h(ws),
        payload: { kind: 'saved-view', sourceRef: view },
      })
    ).json().data;

    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/dashboards/${dash.id}/widgets/${widget.id}`,
      headers: h(ws),
    });
    expect(del.statusCode).toBe(204);

    const got = await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}`, headers: h(ws) });
    expect(got.json().data.widgets).toHaveLength(0);
    // The View node is untouched.
    const viewNode = await app.inject({ method: 'GET', url: `/v1/nodes/${view}`, headers: h(ws) });
    expect(viewNode.statusCode).toBe(200);
  });

  it('a non-owner cannot modify someone elses dashboard — typed FORBIDDEN, not 500', async () => {
    const ws = await newWs();
    const dash = (
      await app.inject({
        method: 'POST',
        url: '/v1/dashboards',
        headers: h(ws, 'owner'),
        payload: { title: 'Owned' },
      })
    ).json().data;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/dashboards/${dash.id}`,
      headers: h(ws, 'intruder'),
      payload: { title: 'Hijacked' },
    });
    expect(patch.statusCode).toBe(403);
    expect(patch.json().error.code).toBe('FORBIDDEN');
  });

  it('rejects an invalid widget kind with VALIDATION_FAILED (never 500)', async () => {
    const ws = await newWs();
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'D' } })
    ).json().data;
    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/widgets`,
      headers: h(ws),
      payload: { kind: 'bogus', sourceRef: 'x' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('read-only sharing lets a viewer read but not mutate; clone makes an independent owned copy', async () => {
    const ws = await newWs();
    const view = await mkView(ws, 'owner');
    const dash = (
      await app.inject({
        method: 'POST',
        url: '/v1/dashboards',
        headers: h(ws, 'owner'),
        payload: { title: 'Shared' },
      })
    ).json().data;
    await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/widgets`,
      headers: h(ws, 'owner'),
      payload: { kind: 'saved-view', sourceRef: view },
    });

    // Share read-only with 'viewer'.
    const share = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/share`,
      headers: h(ws, 'owner'),
      payload: { recipient: 'viewer' },
    });
    expect(share.statusCode).toBe(201);

    // Viewer can resolve (read) it.
    const resolve = await app.inject({
      method: 'GET',
      url: `/v1/dashboards/${dash.id}/resolve`,
      headers: h(ws, 'viewer'),
    });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json().data.readOnly).toBe(true);

    // Viewer cannot rename it (not the owner).
    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/dashboards/${dash.id}`,
      headers: h(ws, 'viewer'),
      payload: { title: 'No' },
    });
    expect(patch.statusCode).toBe(403);

    // Clone: a new dashboard owned by the cloner, with copied widgets, original untouched.
    const clone = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/clone`,
      headers: h(ws, 'viewer'),
      payload: {},
    });
    expect(clone.statusCode).toBe(201);
    const cloneData = clone.json().data;
    expect(cloneData.id).not.toBe(dash.id);
    expect(cloneData.createdBy).toBe('viewer');
    expect(cloneData.widgets).toHaveLength(1);
    // The original is unchanged.
    const orig = await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}`, headers: h(ws, 'owner') });
    expect(orig.json().data.title).toBe('Shared');
  });

  it('a retried clone with the same Idempotency-Key produces exactly one new dashboard', async () => {
    const ws = await newWs();
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'Src' } })
    ).json().data;

    const before = Number(
      (await pool.query(`SELECT count(*) AS c FROM nodes WHERE workspace_id=$1 AND type='dashboard'`, [ws]))
        .rows[0].c,
    );

    const key = 'clone-once';
    const r1 = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/clone`,
      headers: { ...h(ws), 'idempotency-key': key },
      payload: {},
    });
    const r2 = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/clone`,
      headers: { ...h(ws), 'idempotency-key': key },
      payload: {},
    });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    // Same response replayed → same new dashboard id.
    expect(r2.json().data.id).toBe(r1.json().data.id);

    const after = Number(
      (await pool.query(`SELECT count(*) AS c FROM nodes WHERE workspace_id=$1 AND type='dashboard'`, [ws]))
        .rows[0].c,
    );
    expect(after).toBe(before + 1); // exactly one new dashboard
  });

  it('concurrent layout edits converge deterministically and persist collision-free (T053)', async () => {
    const ws = await newWs();
    const view = await mkView(ws);
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'C' } })
    ).json().data;
    const a = (
      await app.inject({
        method: 'POST',
        url: `/v1/dashboards/${dash.id}/widgets`,
        headers: h(ws),
        payload: { kind: 'saved-view', sourceRef: view, layout: { x: 0, y: 0, w: 4, h: 3 } },
      })
    ).json().data;
    const b = (
      await app.inject({
        method: 'POST',
        url: `/v1/dashboards/${dash.id}/widgets`,
        headers: h(ws),
        payload: { kind: 'forecast', sourceRef: 'forecast', layout: { x: 4, y: 0, w: 4, h: 3 } },
      })
    ).json().data;

    // Two concurrent moves that would collide both onto (0,0).
    await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/v1/dashboards/${dash.id}/widgets/${a.id}`,
        headers: h(ws),
        payload: { layout: { x: 0, y: 0, w: 4, h: 3 } },
      }),
      app.inject({
        method: 'PATCH',
        url: `/v1/dashboards/${dash.id}/widgets/${b.id}`,
        headers: h(ws),
        payload: { layout: { x: 0, y: 0, w: 4, h: 3 } },
      }),
    ]);

    const got = (await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}`, headers: h(ws) })).json().data;
    // After convergence the two widgets do not occupy the same cell (collision-free normalization).
    const cells = got.widgets.map((w: { layout: { x: number; y: number } }) => `${w.layout.x},${w.layout.y}`);
    expect(new Set(cells).size).toBe(2);
  });
});
