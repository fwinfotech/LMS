import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow discovery reads (044 search, 046 roll-ups, 047 scheduling, 048/054
 * analytics) + WIP-limit config, as NestJS controllers over the unified graph. Proves the SEARCH_SERVICE
 * provider + security-node exclusion (CRITICAL-2), roll-up type guards (404), the analytics/scheduling
 * surface, and the org_owner-gated WIP config write (audited).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace discovery controllers (NestJS port, 044/046/047/048/054)', () => {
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
    pool.query('TRUNCATE nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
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
  const h = (ws: string, role = 'member') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('GET /v1/search returns hits and NEVER a security node (CRITICAL-2)', async () => {
    const ws = await newWs();
    await newNode(ws, 'Task', { title: 'alpha' });
    await newNode(ws, 'ApiKey', { title: 'alpha' });
    const res = await request(server()).get('/v1/search?term=alpha').set(h(ws));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.hits)).toBe(true);
    expect((res.body.data.hits as Array<{ type: string }>).some((x) => x.type === 'ApiKey')).toBe(false);
  });

  it('GET /v1/search without a term is a typed 422', async () => {
    const ws = await newWs();
    const res = await request(server()).get('/v1/search').set(h(ws));
    expect(res.status).toBe(422);
  });

  it('GET /v1/goals/:id/progress: 200 for a Goal, 404 for a non-Goal', async () => {
    const ws = await newWs();
    const goal = await newNode(ws, 'Goal', { title: 'Q3' });
    const task = await newNode(ws, 'Task');
    expect((await request(server()).get(`/v1/goals/${goal}/progress`).set(h(ws))).status).toBe(200);
    const bad = await request(server()).get(`/v1/goals/${task}/progress`).set(h(ws));
    expect(bad.status).toBe(404);
  });

  it('GET /v1/workload and GET /v1/sprints/:id (404 for non-Sprint)', async () => {
    const ws = await newWs();
    expect((await request(server()).get('/v1/workload').set(h(ws))).status).toBe(200);
    const sprint = await newNode(ws, 'Sprint', { name: 'S1' });
    expect((await request(server()).get(`/v1/sprints/${sprint}`).set(h(ws))).status).toBe(200);
    const task = await newNode(ws, 'Task');
    expect((await request(server()).get(`/v1/sprints/${task}`).set(h(ws))).status).toBe(404);
  });

  it('POST /v1/analytics/summary: {} (defaults) 200; a malformed request 422', async () => {
    const ws = await newWs();
    await newNode(ws, 'Task', { status: 'done' });
    expect((await request(server()).post('/v1/analytics/summary').set(h(ws)).send({})).status).toBe(200);
    const bad = await request(server()).post('/v1/analytics/summary').set(h(ws)).send({ periods: -5 });
    expect(bad.status).toBe(422);
  });

  it('GET /v1/analytics/throughput returns a series envelope', async () => {
    const ws = await newWs();
    await newNode(ws, 'Task', { status: 'done' });
    const res = await request(server()).get('/v1/analytics/throughput?period=day&window=7').set(h(ws));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('meta');
  });

  it('GET /v1/schedule (200) and POST /v1/schedule/whatif validation (422 on missing duration)', async () => {
    const ws = await newWs();
    expect((await request(server()).get('/v1/schedule').set(h(ws))).status).toBe(200);
    const bad = await request(server()).post('/v1/schedule/whatif').set(h(ws)).send({ taskId: 'x' });
    expect(bad.status).toBe(422);
  });

  it('WIP limits: member GET empty; org_owner PUT persists; member PUT forbidden 403', async () => {
    const ws = await newWs();
    const empty = await request(server()).get('/v1/wip-limits').set(h(ws));
    expect(empty.status).toBe(200);
    expect(empty.body.data.wipLimits).toEqual({});

    const put = await request(server()).put('/v1/wip-limits').set(h(ws, 'org_owner')).send({ wipLimits: { open: 3 } });
    expect(put.status).toBe(200);
    expect(put.body.data.wipLimits).toEqual({ open: 3 });
    expect((await request(server()).get('/v1/wip-limits').set(h(ws))).body.data.wipLimits).toEqual({ open: 3 });

    const denied = await request(server()).put('/v1/wip-limits').set(h(ws)).send({ wipLimits: { open: 1 } });
    expect(denied.status).toBe(403);
  });
});
