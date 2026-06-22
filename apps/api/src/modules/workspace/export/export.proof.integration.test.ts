import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow CSV/PDF export routes (049), as NestJS controllers over the unified
 * graph + shared SchedulingService + @repo/reporting. Proves the single-analytic + dashboard exports,
 * type/metric validation (422), dashboard 404s, and the typed QUOTA_EXCEEDED row cap (never a 500).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace export controller (NestJS port, 049)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool.query('TRUNCATE nodes, edges, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string, type: string, props: Record<string, unknown> = {}) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,$2,$3) RETURNING id`,
        [ws, type, JSON.stringify(props)],
      )
    ).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'member' });

  it('single-analytic export (board/cpm/forecast) returns a CSV artifact (200)', async () => {
    const ws = await newWs();
    await newNode(ws, 'Task', { title: 'A', status: 'open' });
    for (const metric of ['board', 'cpm', 'forecast', 'cycle-time']) {
      const res = await request(server()).post(`/v1/analytics/${metric}/export`).set(h(ws)).send({ format: 'csv' });
      expect(res.status).toBe(200);
      expect(res.body.data).toBeTruthy();
    }
  });

  it('an unknown metric and a bad format are typed 422s', async () => {
    const ws = await newWs();
    expect((await request(server()).post('/v1/analytics/bogus/export').set(h(ws)).send({ format: 'csv' })).status).toBe(
      422,
    );
    expect((await request(server()).post('/v1/analytics/board/export').set(h(ws)).send({ format: 'xml' })).status).toBe(
      422,
    );
  });

  it('the row cap is a typed QUOTA_EXCEEDED, never a 500 (FR-017)', async () => {
    const ws = await newWs();
    await newNode(ws, 'Task', { title: 'A' });
    const res = await request(server())
      .post('/v1/analytics/board/export')
      .set(h(ws))
      .send({ format: 'csv', rowCap: 0 });
    expect(res.body.error.code).toBe('QUOTA_EXCEEDED');
    expect(res.status).toBeLessThan(500);
  });

  it('dashboard export: 200 for a dashboard (with a widget), 404 for missing/non-dashboard', async () => {
    const ws = await newWs();
    const dash = await newNode(ws, 'dashboard', { title: 'Ops' });
    const task = await newNode(ws, 'Task', { title: 'T' });
    await pool.query(`INSERT INTO edges(workspace_id, from_id, to_id, type) VALUES ($1,$2,$3,'dashboard_widget')`, [
      ws,
      dash,
      task,
    ]);
    const ok = await request(server()).post(`/v1/dashboards/${dash}/export`).set(h(ws)).send({ format: 'csv' });
    expect(ok.status).toBe(200);

    expect(
      (await request(server()).post(`/v1/dashboards/${uuidv7()}/export`).set(h(ws)).send({ format: 'csv' })).status,
    ).toBe(404);
    expect((await request(server()).post(`/v1/dashboards/${task}/export`).set(h(ws)).send({ format: 'csv' })).status).toBe(
      404,
    );
  });

  it('a widgetId that does not exist on the dashboard is a 404', async () => {
    const ws = await newWs();
    const dash = await newNode(ws, 'dashboard', { title: 'Ops' });
    const res = await request(server())
      .post(`/v1/dashboards/${dash}/export`)
      .set(h(ws))
      .send({ format: 'csv', widgetId: uuidv7() });
    expect(res.status).toBe(404);
  });
});
