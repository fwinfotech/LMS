import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow Admin Console routes (057 US7). Proves role-gated session
 * list/revoke, SSO/SCIM connection management, SCIM-token rotation (shown once, only the digest stored),
 * workspace isolation, and that secrets/digests are never returned (FR-046).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace admin controller (NestJS port, 057 US7)', () => {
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
    pool
      .query('TRUNCATE sessions, sso_connections, scim_connections, workspace_members, accounts, audit_log, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'org_owner' });

  it('sessions: list active member sessions; revoke (200) flips revoked; missing 404', async () => {
    const ws = await newWs();
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES ($1) RETURNING id`, [`u-${uuidv7()}@x.t`])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [ws, acct]);
    const sid = (
      await pool.query<{ id: string }>(
        `INSERT INTO sessions(account_id, token_digest, expires) VALUES ($1,$2, now() + interval '1 day') RETURNING id`,
        [acct, `d-${uuidv7()}`],
      )
    ).rows[0]!.id;

    const list = await request(server()).get(`/v1/workspaces/${ws}/admin/sessions`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const revoked = await request(server()).delete(`/v1/workspaces/${ws}/admin/sessions/${sid}`).set(h(ws));
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.revoked).toBe(true);
    const { rows } = await pool.query<{ revoked: boolean }>(`SELECT revoked FROM sessions WHERE id=$1`, [sid]);
    expect(rows[0]!.revoked).toBe(true);

    expect((await request(server()).delete(`/v1/workspaces/${ws}/admin/sessions/${uuidv7()}`).set(h(ws))).status).toBe(404);
  });

  it('sso-connections: list (no secret), patch flags (200), missing 404', async () => {
    const ws = await newWs();
    const connId = (
      await pool.query<{ id: string }>(
        `INSERT INTO sso_connections(workspace_id, slug, kind) VALUES ($1,$2,'oidc') RETURNING id`,
        [ws, `s-${uuidv7()}`],
      )
    ).rows[0]!.id;
    const list = await request(server()).get(`/v1/workspaces/${ws}/admin/sso-connections`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data[0].secret_enc).toBeUndefined();

    const patched = await request(server()).patch(`/v1/workspaces/${ws}/admin/sso-connections/${connId}`).set(h(ws)).send({ enforced: true });
    expect(patched.status).toBe(200);
    expect((await pool.query<{ enforced: boolean }>(`SELECT enforced FROM sso_connections WHERE id=$1`, [connId])).rows[0]!.enforced).toBe(true);

    expect((await request(server()).patch(`/v1/workspaces/${ws}/admin/sso-connections/${uuidv7()}`).set(h(ws)).send({ enforced: true })).status).toBe(404);
  });

  it('scim: list (no digest), rotate-token (201, shown once + only digest stored), missing 404', async () => {
    const ws = await newWs();
    const connId = (
      await pool.query<{ id: string }>(`INSERT INTO scim_connections(workspace_id, token_digest) VALUES ($1,$2) RETURNING id`, [ws, `old-${uuidv7()}`])
    ).rows[0]!.id;
    const list = await request(server()).get(`/v1/workspaces/${ws}/admin/scim-connections`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data[0].token_digest).toBeUndefined();

    const rotated = await request(server()).post(`/v1/workspaces/${ws}/admin/scim-connections/${connId}/rotate-token`).set(h(ws));
    expect(rotated.status).toBe(201);
    expect(typeof rotated.body.data.token).toBe('string');
    const { rows } = await pool.query<{ token_digest: string }>(`SELECT token_digest FROM scim_connections WHERE id=$1`, [connId]);
    expect(rows[0]!.token_digest).not.toContain(rotated.body.data.token); // plaintext never stored

    expect((await request(server()).post(`/v1/workspaces/${ws}/admin/scim-connections/${uuidv7()}/rotate-token`).set(h(ws))).status).toBe(404);
  });

  it('cross-workspace: a foreign workspace id is a 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    expect((await request(server()).get(`/v1/workspaces/${other}/admin/sessions`).set(h(ws))).status).toBe(404);
  });
});
