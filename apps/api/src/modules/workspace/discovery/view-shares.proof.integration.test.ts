import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow saved-view sharing + resolution (045 US4), incl. the PUBLIC token
 * route, as NestJS controllers. Proves owner/admin-gated share+revoke, idempotent member share, the
 * member/owner resolve grant check, and the guard-less link route (token grants read; revoked token 404).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace view-shares controllers (NestJS port, 045 US4)', () => {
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
    pool.query('TRUNCATE view_shares, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newView = async (ws: string, owner: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties, created_by) VALUES ($1,'View',$2,$3) RETURNING id`,
        [ws, JSON.stringify({ name: 'V', query: 'tasks()' }), owner],
      )
    ).rows[0]!.id;
  const server = () => app.getHttpServer();
  const admin = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'org_admin' });
  const as = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });

  it('link share: mint (201) -> public token resolve (200, no auth) -> revoke (204) -> token 404', async () => {
    const ws = await newWs();
    const view = await newView(ws, uuidv7());
    const minted = await request(server()).post(`/v1/views/${view}/shares`).set(admin(ws)).send({ link: true });
    expect(minted.status).toBe(201);
    expect(minted.body.data.kind).toBe('link');
    const token = minted.body.data.token as string;
    const shareId = minted.body.data.id as string;

    const open = await request(server()).get(`/v1/views/resolve?token=${token}`); // no auth headers
    expect(open.status).toBe(200);
    expect(open.body.data.view.id).toBe(view);
    expect(Array.isArray(open.body.data.nodes)).toBe(true);

    const revoked = await request(server()).delete(`/v1/views/${view}/shares/${shareId}`).set(admin(ws));
    expect(revoked.status).toBe(204);
    expect((await request(server()).get(`/v1/views/resolve?token=${token}`)).status).toBe(404);
  });

  it('member share is idempotent; recipient/owner resolve 200; a stranger is 403', async () => {
    const ws = await newWs();
    const owner = uuidv7();
    const recipient = uuidv7();
    const view = await newView(ws, owner);

    const s1 = await request(server()).post(`/v1/views/${view}/shares`).set(admin(ws)).send({ recipient });
    expect(s1.status).toBe(201);
    expect(s1.body.data.kind).toBe('member');
    const s2 = await request(server()).post(`/v1/views/${view}/shares`).set(admin(ws)).send({ recipient });
    expect(s2.body.data.id).toBe(s1.body.data.id); // idempotent re-share reuses the edge

    expect((await request(server()).get(`/v1/views/${view}/resolve`).set(as(ws, owner))).status).toBe(200);
    expect((await request(server()).get(`/v1/views/${view}/resolve`).set(as(ws, recipient))).status).toBe(200);
    const stranger = await request(server()).get(`/v1/views/${view}/resolve`).set(as(ws, uuidv7()));
    expect(stranger.status).toBe(403);
  });

  it('sharing a non-View node is a typed 404', async () => {
    const ws = await newWs();
    const task = (
      await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])
    ).rows[0]!.id;
    const res = await request(server()).post(`/v1/views/${task}/shares`).set(admin(ws)).send({ link: true });
    expect(res.status).toBe(404);
  });

  it('a public token that does not exist is a 404 (no leak)', async () => {
    const res = await request(server()).get(`/v1/views/resolve?token=${uuidv7()}`);
    expect(res.status).toBe(404);
  });
});
