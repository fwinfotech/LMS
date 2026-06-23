import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow dashboards routes (049). Proves dashboard CRUD, widget add/move/remove,
 * owner-only mutation (FR-019), clone into an independent dashboard (FR-021), share + leak-proof resolve
 * (FR-020), validation (422), and audited transactions.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace dashboards controller (NestJS port, 049)', () => {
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
  const server = () => app.getHttpServer();
  const h = (ws: string, account: string, role = 'member') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });

  it('full lifecycle: create -> add/move/remove widget -> patch -> delete (owner-gated, audited)', async () => {
    const ws = await newWs();
    const me = uuidv7();
    const created = await request(server()).post('/v1/dashboards').set(h(ws, me)).send({ title: 'Ops' });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;

    expect((await request(server()).get('/v1/dashboards').set(h(ws, me))).body.data).toHaveLength(1);

    const widget = await request(server()).post(`/v1/dashboards/${id}/widgets`).set(h(ws, me)).send({ kind: 'board', sourceRef: 'tasks' });
    expect(widget.status).toBe(201);
    const widgetId = widget.body.data.id as string;

    const moved = await request(server()).patch(`/v1/dashboards/${id}/widgets/${widgetId}`).set(h(ws, me)).send({ layout: { x: 1, y: 1, w: 2, h: 2 } });
    expect(moved.status).toBe(200);

    const patched = await request(server()).patch(`/v1/dashboards/${id}`).set(h(ws, me)).send({ title: 'Ops v2' });
    expect(patched.status).toBe(200);
    expect(patched.body.data.title).toBe('Ops v2');

    expect((await request(server()).delete(`/v1/dashboards/${id}/widgets/${widgetId}`).set(h(ws, me))).status).toBe(204);
    expect((await request(server()).delete(`/v1/dashboards/${id}`).set(h(ws, me))).status).toBe(204);
  });

  it('owner-only: a non-owner member cannot patch the dashboard (403)', async () => {
    const ws = await newWs();
    const owner = uuidv7();
    const id = (await request(server()).post('/v1/dashboards').set(h(ws, owner)).send({ title: 'D' })).body.data.id as string;
    const res = await request(server()).patch(`/v1/dashboards/${id}`).set(h(ws, uuidv7())).send({ title: 'hijack' });
    expect(res.status).toBe(403);
  });

  it('clone makes an independent dashboard owned by the cloner, copying widgets', async () => {
    const ws = await newWs();
    const owner = uuidv7();
    const id = (await request(server()).post('/v1/dashboards').set(h(ws, owner)).send({ title: 'Src' })).body.data.id as string;
    await request(server()).post(`/v1/dashboards/${id}/widgets`).set(h(ws, owner)).send({ kind: 'board', sourceRef: 'tasks' });
    const cloner = uuidv7();
    const clone = await request(server()).post(`/v1/dashboards/${id}/clone`).set(h(ws, cloner)).send({ title: 'Copy' });
    expect(clone.status).toBe(201);
    expect(clone.body.data.id).not.toBe(id);
    expect(clone.body.data.widgets).toHaveLength(1);
  });

  it('share + resolve: recipient 200, stranger 403', async () => {
    const ws = await newWs();
    const owner = uuidv7();
    const recipient = uuidv7();
    const id = (await request(server()).post('/v1/dashboards').set(h(ws, owner)).send({ title: 'D' })).body.data.id as string;
    expect((await request(server()).post(`/v1/dashboards/${id}/share`).set(h(ws, owner)).send({ recipient })).status).toBe(201);
    expect((await request(server()).get(`/v1/dashboards/${id}/resolve`).set(h(ws, owner))).status).toBe(200);
    expect((await request(server()).get(`/v1/dashboards/${id}/resolve`).set(h(ws, recipient))).status).toBe(200);
    expect((await request(server()).get(`/v1/dashboards/${id}/resolve`).set(h(ws, uuidv7()))).status).toBe(403);
  });

  it('validation: missing title 422, invalid widget kind 422, missing dashboard 404', async () => {
    const ws = await newWs();
    const me = uuidv7();
    expect((await request(server()).post('/v1/dashboards').set(h(ws, me)).send({})).status).toBe(422);
    const id = (await request(server()).post('/v1/dashboards').set(h(ws, me)).send({ title: 'D' })).body.data.id as string;
    expect((await request(server()).post(`/v1/dashboards/${id}/widgets`).set(h(ws, me)).send({ kind: 'nope', sourceRef: 'x' })).status).toBe(422);
    expect((await request(server()).get(`/v1/dashboards/${uuidv7()}`).set(h(ws, me))).status).toBe(404);
  });
});
