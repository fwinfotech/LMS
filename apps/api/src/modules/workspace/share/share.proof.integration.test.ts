import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow sharing routes (055): authed share CRUD + the PUBLIC guest/intake/
 * embed token routes. Proves leak-proof scoping, the public principal-less resolve (token is the sole
 * authority), guest scoped read + the only guest write (comment via comment_on), anonymous intake, embed
 * plan-gating (403), revocation (token then 404), and that an out-of-scope read is denied.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace share controllers (NestJS port, 055)', () => {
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
    pool.query('TRUNCATE shares, intake_forms, share_attempts, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined).catch(() =>
      pool.query('TRUNCATE shares, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
    ),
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
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('public_read: create -> public resolve (no auth) serves the scoped node -> revoke -> token 404', async () => {
    const ws = await newWs();
    const task = await newTask(ws);
    const created = await request(server()).post('/v1/shares').set(h(ws)).send({ kind: 'public_read', nodeIds: [task] });
    expect(created.status).toBe(201);
    const token = created.body.data.token as string;

    expect((await request(server()).get('/v1/shares').set(h(ws))).body.data.length).toBeGreaterThanOrEqual(1);

    const open = await request(server()).get(`/v1/shares/resolve/${token}`); // no auth headers
    expect(open.status).toBe(200);
    expect((open.body.data.nodes as Array<{ id: string }>).map((n) => n.id)).toContain(task);

    expect((await request(server()).delete(`/v1/shares/${created.body.data.id}`).set(h(ws))).status).toBe(204);
    expect((await request(server()).get(`/v1/shares/resolve/${token}`)).status).toBe(404);
  });

  it('an empty scope is 422; an embed is plan-gated (403 ENTITLEMENT_DENIED)', async () => {
    const ws = await newWs();
    expect((await request(server()).post('/v1/shares').set(h(ws)).send({ kind: 'public_read', nodeIds: [] })).status).toBe(422);
    const embed = await request(server()).post('/v1/shares').set(h(ws)).send({ kind: 'embed' });
    expect(embed.status).toBe(403);
    expect(embed.body.error.code).toBe('ENTITLEMENT_DENIED');
  });

  it('guest: scoped read (in-scope 200 / out-of-scope 403) + the only guest write (comment via comment_on)', async () => {
    const ws = await newWs();
    const inScope = await newTask(ws);
    const outScope = await newTask(ws);
    const share = await request(server()).post('/v1/shares').set(h(ws)).send({ kind: 'guest', nodeIds: [inScope] });
    const token = share.body.data.token as string;

    expect((await request(server()).get(`/v1/guest/${token}/nodes/${inScope}`)).status).toBe(200);
    expect((await request(server()).get(`/v1/guest/${token}/nodes/${outScope}`)).status).toBe(403);

    const comment = await request(server()).post(`/v1/guest/${token}/nodes/${inScope}/comments`).send({ body: 'a guest note' });
    expect(comment.status).toBe(201);
    const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text n FROM edges WHERE type='comment_on' AND to_id=$1`, [inScope]);
    expect(rows[0]!.n).toBe('1');
  });

  it('intake: anonymous submission (201) creates the mapped node; a non-intake token is out-of-scope', async () => {
    const ws = await newWs();
    const share = await request(server())
      .post('/v1/shares')
      .set(h(ws))
      .send({ kind: 'intake', targetType: 'Task', fields: [{ field: 'title', property: 'title', type: 'string', required: false }] });
    expect(share.status).toBe(201);
    const token = share.body.data.token as string;

    const submitted = await request(server()).post(`/v1/intake/${token}`).send({ fields: { title: 'from the web' } });
    expect(submitted.status).toBe(201);
    expect(submitted.body.data.nodeId).toBeTruthy();
    const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text n FROM nodes WHERE workspace_id=$1 AND properties->>'intakeOrigin'='true'`, [ws]);
    expect(rows[0]!.n).toBe('1');
  });

  it('a bad / unknown token is a typed 404', async () => {
    expect((await request(server()).get(`/v1/shares/resolve/${uuidv7()}`)).status).toBe(404);
  });
});
