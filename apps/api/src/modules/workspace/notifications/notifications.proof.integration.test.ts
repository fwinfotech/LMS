import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow notification routes (051): the recipient's inbox + preferences +
 * per-node mute. Proves recipient-scoping (own notifications only), unread-count/mark-read/read-all,
 * preference validation (typed 422), and the per-node mute read-permission gate (FR-013/023).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace notifications controller (NestJS port, 051)', () => {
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
  const seedNotif = async (ws: string, recipient: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'notification',$2) RETURNING id`,
        [ws, JSON.stringify({ recipientId: recipient, status: 'unread', kind: 'mention', importance: 'normal', channel: 'in_app' })],
      )
    ).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });

  it('inbox + unread-count + mark-read + read-all are recipient-scoped', async () => {
    const ws = await newWs();
    const me = uuidv7();
    const n1 = await seedNotif(ws, me);
    await seedNotif(ws, me);
    await seedNotif(ws, uuidv7()); // someone else's — must never appear

    const inbox = await request(server()).get('/v1/notifications').set(h(ws, me));
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toHaveLength(2);

    expect((await request(server()).get('/v1/notifications/unread-count').set(h(ws, me))).body.data.count).toBe(2);

    const read = await request(server()).post(`/v1/notifications/${n1}/read`).set(h(ws, me));
    expect(read.status).toBe(200);
    expect((await request(server()).get('/v1/notifications/unread-count').set(h(ws, me))).body.data.count).toBe(1);

    expect((await request(server()).post('/v1/notifications/read-all').set(h(ws, me))).body.data.changed).toBe(1);
    expect((await request(server()).get('/v1/notifications/unread-count').set(h(ws, me))).body.data.count).toBe(0);
  });

  it("mark-read of another recipient's (or missing) notification is a 404, never a leak", async () => {
    const ws = await newWs();
    const other = await seedNotif(ws, uuidv7());
    expect((await request(server()).post(`/v1/notifications/${other}/read`).set(h(ws, uuidv7()))).status).toBe(404);
    expect((await request(server()).post(`/v1/notifications/${uuidv7()}/read`).set(h(ws, uuidv7()))).status).toBe(404);
  });

  it('preferences: defaults, valid update reflected, invalid hour 422', async () => {
    const ws = await newWs();
    const me = uuidv7();
    expect((await request(server()).get('/v1/notifications/preferences').set(h(ws, me))).status).toBe(200);
    const upd = await request(server()).patch('/v1/notifications/preferences').set(h(ws, me)).send({ quietStartHour: 22 });
    expect(upd.status).toBe(200);
    expect(upd.body.data.quietStartHour).toBe(22);
    expect((await request(server()).patch('/v1/notifications/preferences').set(h(ws, me)).send({ quietStartHour: 99 })).status).toBe(422);
  });

  it('per-node mute: a readable node 200; a missing node 404; non-boolean 422', async () => {
    const ws = await newWs();
    const me = uuidv7();
    const task = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])).rows[0]!.id;
    const ok = await request(server()).patch(`/v1/nodes/${task}/notification-preference`).set(h(ws, me)).send({ muted: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data.muted).toBe(true);
    expect((await request(server()).patch(`/v1/nodes/${uuidv7()}/notification-preference`).set(h(ws, me)).send({ muted: true })).status).toBe(404);
    expect((await request(server()).patch(`/v1/nodes/${task}/notification-preference`).set(h(ws, me)).send({ muted: 'yes' })).status).toBe(422);
  });
});
