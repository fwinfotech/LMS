import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow presence routes (052) as NestJS controllers, over HTTP against the
 * unified novaflow-schema presence table. Proves the workspace-isolation no-leak (404 before store),
 * server-clock expiry, refresh-in-place, idempotent leave, per-principal heartbeat rate limit (429), and
 * the {accountId,lastSeen} projection.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace presence controller (NestJS port, 052)', () => {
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
    pool.query('TRUNCATE presence, nodes, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });

  it('heartbeat (200) records the caller as the sole viewer; two viewers both list', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    const b = uuidv7();
    const beat = await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, a)).send({});
    expect(beat.status).toBe(200);
    expect(beat.body.data).toEqual([{ accountId: a, lastSeen: expect.any(String) }]);

    await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, b)).send({});
    const list = await request(server()).get(`/v1/nodes/${node}/presence`).set(h(ws, a));
    expect(list.status).toBe(200);
    expect((list.body.data as Array<{ accountId: string }>).map((v) => v.accountId).sort()).toEqual([a, b].sort());
  });

  it('repeated heartbeat refreshes in place — exactly one row per member+node (FR-015)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    for (let i = 0; i < 3; i++) await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, a)).send({});
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text n FROM presence WHERE workspace_id=$1 AND node_id=$2 AND account_id=$3`,
      [ws, node, a],
    );
    expect(rows[0]!.n).toBe('1');
  });

  it('a stale viewer drops off after the expiry window, judged by the server clock', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, a)).send({});
    await pool.query(`UPDATE presence SET last_seen = now() - interval '10 minutes' WHERE node_id=$1`, [node]);
    const list = await request(server()).get(`/v1/nodes/${node}/presence`).set(h(ws, a));
    expect(list.body.data).toEqual([]);
  });

  it('DELETE leave clears the viewer (204); leaving when absent is an idempotent 204', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, a)).send({});
    const left = await request(server()).delete(`/v1/nodes/${node}/presence`).set(h(ws, a));
    expect(left.status).toBe(204);
    expect((await request(server()).get(`/v1/nodes/${node}/presence`).set(h(ws, a))).body.data).toEqual([]);
    const again = await request(server()).delete(`/v1/nodes/${node}/presence`).set(h(ws, a));
    expect(again.status).toBe(204);
  });

  it('heartbeat to a missing node is 404 NOT_FOUND and writes no presence (FR-017)', async () => {
    const ws = await newWs();
    const a = uuidv7();
    const missing = uuidv7();
    const res = await request(server()).post(`/v1/nodes/${missing}/presence`).set(h(ws, a)).send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text n FROM presence WHERE node_id=$1`, [missing]);
    expect(rows[0]!.n).toBe('0');
  });

  it("a node from another workspace is a 404, never a leak (FR-018)", async () => {
    const a = await newWs();
    const b = await newWs();
    const nodeA = await newNode(a);
    const res = await request(server()).post(`/v1/nodes/${nodeA}/presence`).set(h(b, uuidv7())).send({});
    expect(res.status).toBe(404);
  });

  it('a heartbeat flood from one client is rate-limited 429 and never amplifies the row (FR-020)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await request(server()).post(`/v1/nodes/${node}/presence`).set(h(ws, a)).send({})).status);
    }
    expect(statuses).toContain(429);
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text n FROM presence WHERE node_id=$1 AND account_id=$2`,
      [node, a],
    );
    expect(rows[0]!.n).toBe('1');
  });

  it('an unauthenticated request is rejected 401', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const res = await request(server()).get(`/v1/nodes/${node}/presence`);
    expect(res.status).toBe(401);
  });
});
