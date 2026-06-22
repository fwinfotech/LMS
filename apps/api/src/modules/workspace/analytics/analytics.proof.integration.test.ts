import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow analytics routes (049: CPM + board) as NestJS controllers, over HTTP
 * against the unified graph. Proves the shared SchedulingService provider, read-only board projection,
 * selection scoping, and the NEVER-500 dependency-cycle re-wrap (typed VALIDATION_FAILED/DEPENDENCY_CYCLE).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace analytics controller (NestJS port, 049)', () => {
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
  const newTask = async (ws: string, props: Record<string, unknown> = {}) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'Task',$2) RETURNING id`,
        [ws, JSON.stringify(props)],
      )
    ).rows[0]!.id;
  const dependsOn = (ws: string, from: string, to: string) =>
    pool.query(`INSERT INTO edges(workspace_id, from_id, to_id, type) VALUES ($1,$2,$3,'depends_on')`, [ws, from, to]);
  const server = () => app.getHttpServer();
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'member' });

  it('POST /v1/analytics/cpm returns a ScheduleResult envelope (200, unscoped)', async () => {
    const ws = await newWs();
    await newTask(ws, { title: 'a', estimate: 3 });
    const res = await request(server()).post('/v1/analytics/cpm').set(h(ws)).send({});
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.criticalPath)).toBe(true);
    expect(res.body.data.scoped).toBe(false);
  });

  it('POST /v1/analytics/board projects one row per Task node; selection scopes it', async () => {
    const ws = await newWs();
    const a = await newTask(ws, { title: 'A', status: 'open', assignee: 'u1', estimate: 2 });
    await newTask(ws, { title: 'B' });
    const all = await request(server()).post('/v1/analytics/board').set(h(ws)).send({});
    expect(all.status).toBe(200);
    expect(all.body.data.rows).toHaveLength(2);
    expect(all.body.data.scoped).toBe(false);
    const rowA = (all.body.data.rows as BoardRowLike[]).find((r) => r.id === a)!;
    expect(rowA).toMatchObject({ title: 'A', status: 'open', assignee: 'u1', estimate: '2' });

    const scoped = await request(server()).post('/v1/analytics/board').set(h(ws)).send({ selection: [a] });
    expect(scoped.body.data.rows).toHaveLength(1);
    expect(scoped.body.data.scoped).toBe(true);
  });

  it('NEVER-500: a dependency cycle is a typed VALIDATION_FAILED with reason DEPENDENCY_CYCLE', async () => {
    const ws = await newWs();
    const a = await newTask(ws, { title: 'A', estimate: 1 });
    const b = await newTask(ws, { title: 'B', estimate: 1 });
    await dependsOn(ws, a, b);
    await dependsOn(ws, b, a);
    const res = await request(server()).post('/v1/analytics/cpm').set(h(ws)).send({});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.reason).toBe('DEPENDENCY_CYCLE');
  });

  it('an unauthenticated request is rejected 401', async () => {
    const ws = await newWs();
    const res = await request(server()).post('/v1/analytics/board').send({});
    void ws;
    expect(res.status).toBe(401);
  });
});

interface BoardRowLike {
  id: string;
  title: string;
  status: string;
  assignee: string;
  estimate: string;
}
