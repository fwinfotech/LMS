/**
 * 049 export integration (US3/US4, T040/T046). CSV + PDF export of forecast/board/cycle-time/CPM widgets
 * and of a whole dashboard matches the analytic values, reflects the active selection scope, and returns
 * a typed cap error (QUOTA_EXCEEDED) past the limit — never a 500 or hang. DB-backed; skips cleanly
 * without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { parseCsv } from '@repo/reporting';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('routes-export (integration)', () => {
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

  const mkTask = async (ws: string, title: string, status = 'open') =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws),
        payload: { type: 'Task', properties: { title, status } },
      })
    ).json().data.id as string;

  const mkDashboardWithBoard = async (ws: string) => {
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'Report' } })
    ).json().data;
    const widget = (
      await app.inject({
        method: 'POST',
        url: `/v1/dashboards/${dash.id}/widgets`,
        headers: h(ws),
        payload: { kind: 'board', sourceRef: 'board' },
      })
    ).json().data;
    return { dash, widget };
  };

  it('CSV export of a board widget matches the node rows and is well-formed', async () => {
    const ws = await newWs();
    const t1 = await mkTask(ws, 'Has, comma');
    await mkTask(ws, 'Second');
    const { dash, widget } = await mkDashboardWithBoard(ws);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'csv', widgetId: widget.id },
    });
    expect(res.statusCode).toBe(200);
    const artifact = res.json().data;
    expect(artifact.format).toBe('csv');
    const parsed = parseCsv(artifact.content);
    // Header + the comma-bearing title round-trips (escaping correct).
    expect(parsed[0]).toEqual(['id', 'title', 'status', 'assignee', 'estimate']);
    const t1Row = parsed.find((r) => r[0] === t1);
    expect(t1Row?.[1]).toBe('Has, comma');
  });

  it('export reflects the active selection scope', async () => {
    const ws = await newWs();
    const t1 = await mkTask(ws, 'Keep');
    await mkTask(ws, 'Drop');
    const { dash, widget } = await mkDashboardWithBoard(ws);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'csv', widgetId: widget.id, selection: [t1] },
    });
    const parsed = parseCsv(res.json().data.content);
    // Header + exactly one data row (only the selected node).
    expect(parsed).toHaveLength(2);
    expect(parsed[1]?.[0]).toBe(t1);
  });

  it('exports a whole dashboard with one section per widget', async () => {
    const ws = await newWs();
    await mkTask(ws, 'T1', 'done');
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(ws), payload: { title: 'Full' } })
    ).json().data;
    for (const kind of ['forecast', 'cycle-time', 'cpm', 'board'] as const) {
      await app.inject({
        method: 'POST',
        url: `/v1/dashboards/${dash.id}/widgets`,
        headers: h(ws),
        payload: { kind, sourceRef: kind },
      });
    }
    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'csv' },
    });
    expect(res.statusCode).toBe(200);
    const content = res.json().data.content as string;
    expect(content).toContain('Forecast');
    expect(content).toContain('Cycle time');
    expect(content).toContain('CPM');
    expect(content).toContain('Board');
  });

  it('CSV export past the row cap returns a typed QUOTA_EXCEEDED (never a 500/hang)', async () => {
    const ws = await newWs();
    await mkTask(ws, 'A');
    await mkTask(ws, 'B');
    const { dash, widget } = await mkDashboardWithBoard(ws);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'csv', widgetId: widget.id, rowCap: 1 },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('QUOTA_EXCEEDED');
    expect(res.json().error.details.reason).toBe('EXPORT_TOO_LARGE');
  });

  it('PDF export carries title, widget content, filter scope, and a timestamp', async () => {
    const ws = await newWs();
    await mkTask(ws, 'A');
    const { dash } = await mkDashboardWithBoard(ws);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'pdf' },
    });
    expect(res.statusCode).toBe(200);
    const content = res.json().data.content as string;
    expect(res.json().data.format).toBe('pdf');
    expect(content).toContain('# Report');
    expect(content).toContain('Filter: none');
    expect(content).toMatch(/Generated: \d{4}-\d{2}-\d{2}T/);
  });

  it('PDF export past the element cap returns a typed cap error', async () => {
    const ws = await newWs();
    await mkTask(ws, 'A');
    await mkTask(ws, 'B');
    const { dash, widget } = await mkDashboardWithBoard(ws);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(ws),
      payload: { format: 'pdf', widgetId: widget.id, elementCap: 1 },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('QUOTA_EXCEEDED');
  });

  it('a single analytic export works without a dashboard', async () => {
    const ws = await newWs();
    await mkTask(ws, 'A');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/analytics/board/export',
      headers: h(ws),
      payload: { format: 'csv' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.format).toBe('csv');
  });
});
