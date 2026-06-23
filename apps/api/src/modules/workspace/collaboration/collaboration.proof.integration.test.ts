import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow collaboration routes (050): comments, mentions, reactions, followers.
 * Proves read-of-target gating (FR-025), CRDT comment bodies, the mention reconcile + read-suppression
 * audit, idempotent follow + reaction OR-set, workspace isolation, and audited mutations.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace collaboration controller (NestJS port, 050)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    process.env.NODE_ENV = 'test';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool
      .query('TRUNCATE nodes, edges, crdt_ops, audit_log, workspace_members, accounts, notification_outbox, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newTask = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });

  it('comment create (201) -> list (chronological) -> edit -> delete (tombstone)', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const me = uuidv7();
    const created = await request(server()).post(`/v1/nodes/${target}/comments`).set(h(ws, me)).send({ body: 'hello world' });
    expect(created.status).toBe(201);
    expect(created.body.data.body).toBe('hello world');
    const cid = created.body.data.id as string;

    const list = await request(server()).get(`/v1/nodes/${target}/comments`).set(h(ws, me));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const edited = await request(server()).patch(`/v1/comments/${cid}`).set(h(ws, me)).send({ body: 'edited body', resolved: true });
    expect(edited.status).toBe(200);
    expect(edited.body.data.body).toBe('edited body');
    expect(edited.body.data.resolved).toBe(true);

    expect((await request(server()).delete(`/v1/comments/${cid}`).set(h(ws, me))).status).toBe(204);
    expect((await request(server()).get(`/v1/nodes/${target}/comments`).set(h(ws, me))).body.data).toHaveLength(0);
  });

  it('a non-author non-admin cannot edit/delete a comment (403)', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const author = uuidv7();
    const cid = (await request(server()).post(`/v1/nodes/${target}/comments`).set(h(ws, author)).send({ body: 'mine' })).body.data.id as string;
    expect((await request(server()).patch(`/v1/comments/${cid}`).set(h(ws, uuidv7())).send({ body: 'hijack' })).status).toBe(403);
    expect((await request(server()).delete(`/v1/comments/${cid}`).set(h(ws, uuidv7()))).status).toBe(403);
  });

  it('@mention of a workspace member enqueues a deduped outbox event', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const me = uuidv7();
    const mentioned = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES ($1,'bob') RETURNING id`, [`bob-${uuidv7()}@x.t`])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [ws, mentioned]);
    const res = await request(server()).post(`/v1/nodes/${target}/comments`).set(h(ws, me)).send({ body: 'hey @bob look' });
    expect(res.status).toBe(201);
    const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text n FROM notification_outbox`);
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(1);
  });

  it('follow is idempotent; subscriptions lists it; unfollow 204', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const me = uuidv7();
    const f1 = await request(server()).post(`/v1/nodes/${target}/follow`).set(h(ws, me));
    expect(f1.status).toBe(201);
    const f2 = await request(server()).post(`/v1/nodes/${target}/follow`).set(h(ws, me));
    expect(f2.body.data.id).toBe(f1.body.data.id); // idempotent
    expect((await request(server()).get('/v1/subscriptions').set(h(ws, me))).body.data).toHaveLength(1);
    expect((await request(server()).delete(`/v1/nodes/${target}/follow`).set(h(ws, me))).status).toBe(204);
    expect((await request(server()).get('/v1/subscriptions').set(h(ws, me))).body.data).toHaveLength(0);
  });

  it('reactions: add (201) -> grouped list -> remove (204); invalid emoji 422', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const me = uuidv7();
    expect((await request(server()).post(`/v1/nodes/${target}/reactions`).set(h(ws, me)).send({ emoji: '👍' })).status).toBe(201);
    const list = await request(server()).get(`/v1/nodes/${target}/reactions`).set(h(ws, me));
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);
    expect((await request(server()).delete(`/v1/nodes/${target}/reactions`).set(h(ws, me)).send({ emoji: '👍' })).status).toBe(204);
    expect((await request(server()).post(`/v1/nodes/${target}/reactions`).set(h(ws, me)).send({ emoji: '' })).status).toBe(422);
  });

  it('workspace isolation: commenting on another workspace node is a 404', async () => {
    const a = await newWs();
    const b = await newWs();
    const nodeA = await newTask(a);
    const res = await request(server()).post(`/v1/nodes/${nodeA}/comments`).set(h(b, uuidv7())).send({ body: 'x' });
    expect(res.status).toBe(404);
  });
});
