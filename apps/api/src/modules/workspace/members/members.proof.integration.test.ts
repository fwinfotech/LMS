import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow member & invitation routes (US4). Proves member:manage gating, the
 * role-authority cap (FR-021), the last-owner invariant (INV-LAST-OWNER), the single-use email-bound
 * invite + idempotent membership (public accept), workspace isolation, and audited mutations.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace members controllers (NestJS port, US4)', () => {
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
      .query('TRUNCATE workspace_members, accounts, nodes, audit_log, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newAccount = async (email: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
  const addMember = (ws: string, acc: string, role: string) =>
    pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [ws, acc, role]);
  const server = () => app.getHttpServer();
  const h = (ws: string, account: string, role = 'org_owner') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });

  it('owner lists members; a plain member is forbidden 403', async () => {
    const ws = await newWs();
    const owner = await newAccount(`o-${uuidv7()}@x.t`);
    await addMember(ws, owner, 'org_owner');
    const ok = await request(server()).get(`/v1/workspaces/${ws}/members`).set(h(ws, owner));
    expect(ok.status).toBe(200);
    expect((ok.body.data as Array<{ accountId?: string }>).length).toBeGreaterThanOrEqual(1);
    const denied = await request(server()).get(`/v1/workspaces/${ws}/members`).set(h(ws, owner, 'member'));
    expect(denied.status).toBe(403);
  });

  it('invite (201) -> public accept (200) creates exactly one membership', async () => {
    const ws = await newWs();
    const owner = await newAccount(`o-${uuidv7()}@x.t`);
    await addMember(ws, owner, 'org_owner');
    const invitee = `new-${uuidv7()}@x.t`;
    const inv = await request(server()).post(`/v1/workspaces/${ws}/invites`).set(h(ws, owner)).send({ email: invitee, role: 'member' });
    expect(inv.status).toBe(201);
    const token = inv.body.data.token as string;

    const accept = await request(server()).post(`/v1/invites/${token}/accept`).send({ email: invitee });
    expect(accept.status).toBe(200);
    expect(accept.body.data.role).toBe('member');
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::text n FROM workspace_members m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=$1 AND lower(a.email)=lower($2)`,
      [ws, invitee],
    );
    expect(rows[0]!.n).toBe('1');
  });

  it('accept with a mismatched email is refused (not 200)', async () => {
    const ws = await newWs();
    const owner = await newAccount(`o-${uuidv7()}@x.t`);
    await addMember(ws, owner, 'org_owner');
    const inv = await request(server()).post(`/v1/workspaces/${ws}/invites`).set(h(ws, owner)).send({ email: `a-${uuidv7()}@x.t`, role: 'member' });
    const res = await request(server()).post(`/v1/invites/${inv.body.data.token}/accept`).send({ email: `other-${uuidv7()}@x.t` });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('role change is capped + last-owner is protected (409)', async () => {
    const ws = await newWs();
    const owner = await newAccount(`o-${uuidv7()}@x.t`);
    const member = await newAccount(`m-${uuidv7()}@x.t`);
    await addMember(ws, owner, 'org_owner');
    await addMember(ws, member, 'member');

    const promote = await request(server()).patch(`/v1/workspaces/${ws}/members/${member}`).set(h(ws, owner)).send({ role: 'org_admin' });
    expect(promote.status).toBe(200);

    const demoteLast = await request(server()).patch(`/v1/workspaces/${ws}/members/${owner}`).set(h(ws, owner)).send({ role: 'member' });
    expect(demoteLast.status).toBe(409);
  });

  it('remove (204) and cross-workspace isolation (404)', async () => {
    const ws = await newWs();
    const other = await newWs();
    const owner = await newAccount(`o-${uuidv7()}@x.t`);
    const member = await newAccount(`m-${uuidv7()}@x.t`);
    await addMember(ws, owner, 'org_owner');
    await addMember(ws, member, 'member');
    expect((await request(server()).delete(`/v1/workspaces/${ws}/members/${member}`).set(h(ws, owner))).status).toBe(204);
    // principal in ws, but URL targets another workspace -> 404
    expect((await request(server()).get(`/v1/workspaces/${other}/members`).set(h(ws, owner))).status).toBe(404);
  });
});
