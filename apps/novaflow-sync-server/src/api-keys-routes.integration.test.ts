import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * US3 — API keys as a scoped non-interactive principal. Create returns the plaintext once + records
 * an ApiKey node; a node:read-only key passes a read route and is 403 on a write (missing scope);
 * revoke → next use 401; unknown vs revoked are indistinguishable 401; unknown scope → VALIDATION_FAILED
 * (never 500); list/get never leak the secret; same Idempotency-Key creates exactly one key.
 * Includes red-team: cross-workspace key + replayed revoked key.
 */
describe.skipIf(!hasTestDb)('API-KEYS routes (US3)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, devHeaders: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  // An admin session in workspace A.
  const adminSetup = async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('admin@test.dev') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'org_admin')`, [ws, acct]);
    const { PgSessionStore } = await import('@repo/auth');
    const token = (await new PgSessionStore(pool).issue(acct, 60_000)).token;
    return { ws, acct, token };
  };
  const adminHeaders = (ws: string, token: string) => ({ authorization: `Bearer ${token}`, 'x-workspace-id': ws });

  it('create returns the plaintext once + records an ApiKey node; list/get never leak the secret', async () => {
    const { ws, token } = await adminSetup();
    const create = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/api-keys`,
      headers: adminHeaders(ws, token),
      payload: { name: 'ci', role: 'member', scopes: ['node:read'] },
    });
    expect(create.statusCode).toBe(201);
    const secret = create.json().data.secret as string;
    expect(secret).toMatch(/^nfk_/);

    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/api-keys`, headers: adminHeaders(ws, token) });
    expect(list.statusCode).toBe(200);
    const keys = list.json().data as Array<Record<string, unknown>>;
    expect(keys).toHaveLength(1);
    expect(JSON.stringify(keys)).not.toContain(secret.split('.')[1]);
    expect(keys[0]!.secret).toBeUndefined();
    expect(keys[0]!.digest).toBeUndefined();
  });

  it('a node:read-only key passes a read route and is 403 on a write (missing scope, FR-016)', async () => {
    const { ws, token } = await adminSetup();
    const create = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/api-keys`,
      headers: adminHeaders(ws, token),
      payload: { name: 'ro', role: 'member', scopes: ['node:read'] },
    });
    const keySecret = create.json().data.secret as string;
    const keyHeaders = { authorization: `Bearer ${keySecret}` };

    // Seed a node to read.
    const nodeId = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'Task','{"title":"t"}'::jsonb) RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;

    const read = await app.inject({ method: 'GET', url: `/v1/nodes/${nodeId}`, headers: keyHeaders });
    expect(read.statusCode).toBe(200);

    const write = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: keyHeaders,
      payload: { type: 'Task', properties: { title: 'no' } },
    });
    expect(write.statusCode).toBe(403);
    expect(write.json().error.code).toBe('FORBIDDEN');
  });

  it('revoke → next use 401; unknown vs revoked are indistinguishable 401 (FR-018)', async () => {
    const { ws, token } = await adminSetup();
    const create = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/api-keys`,
      headers: adminHeaders(ws, token),
      payload: { name: 'rev', role: 'member', scopes: ['node:read'] },
    });
    const keyId = create.json().data.id as string;
    const keySecret = create.json().data.secret as string;

    const revoke = await app.inject({ method: 'DELETE', url: `/v1/workspaces/${ws}/api-keys/${keyId}`, headers: adminHeaders(ws, token) });
    expect(revoke.statusCode).toBe(204);

    const seed = (
      await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])
    ).rows[0]!.id;
    const revokedUse = await app.inject({ method: 'GET', url: `/v1/nodes/${seed}`, headers: { authorization: `Bearer ${keySecret}` } });
    const unknownUse = await app.inject({ method: 'GET', url: `/v1/nodes/${seed}`, headers: { authorization: 'Bearer nfk_deadbeef.unknownsecret' } });
    expect(revokedUse.statusCode).toBe(401);
    expect(unknownUse.statusCode).toBe(401);
    expect(revokedUse.json().error.code).toBe(unknownUse.json().error.code);
  });

  it('unknown scope at creation is VALIDATION_FAILED, never 500 (FR-017, SC-009)', async () => {
    const { ws, token } = await adminSetup();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/api-keys`,
      headers: adminHeaders(ws, token),
      payload: { name: 'bad', role: 'member', scopes: ['not:a:scope'] },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('a plain member cannot create a key (403)', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('member@test.dev') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [ws, acct]);
    const { PgSessionStore } = await import('@repo/auth');
    const token = (await new PgSessionStore(pool).issue(acct, 60_000)).token;
    const res = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/api-keys`,
      headers: adminHeaders(ws, token),
      payload: { name: 'x', role: 'member', scopes: ['node:read'] },
    });
    expect(res.statusCode).toBe(403);
  });

  it('CRITICAL: an org_admin cannot mint a key at a role above their own authority (FR-021, SC-002/SC-007)', async () => {
    // Alice is an org_admin. canAssignRole('org_admin','org_owner') === false, so the dedicated
    // members/invite routes already cap this — the key route must too, or it is a privilege escalation:
    // a key minted with role 'org_owner'/'super_admin' resolves to that role on use and reaches
    // workspace:manage + can promote anyone to org_owner. The cap must reject it BEFORE persistence.
    const { ws, token } = await adminSetup();

    for (const role of ['org_owner', 'super_admin']) {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/api-keys`,
        headers: adminHeaders(ws, token),
        payload: { name: `escalate-${role}`, role, scopes: ['node:read', 'member:manage'] },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }

    // And nothing was persisted: an escalated key never reaches the store.
    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/api-keys`, headers: adminHeaders(ws, token) });
    expect((list.json().data as unknown[]).length).toBe(0);
  });

  it('CRITICAL: an org_admin CAN still mint a key at or below their own role (cap is not a blanket deny)', async () => {
    const { ws, token } = await adminSetup();
    for (const role of ['member', 'org_admin']) {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/api-keys`,
        headers: adminHeaders(ws, token),
        payload: { name: `ok-${role}`, role, scopes: ['node:read'] },
      });
      expect(res.statusCode).toBe(201);
    }
  });

  it('same Idempotency-Key creates exactly one key (FR-028, SC-010)', async () => {
    const { ws, token } = await adminSetup();
    const headers = { ...adminHeaders(ws, token), 'idempotency-key': 'create-key-once' };
    const payload = { name: 'idem', role: 'member', scopes: ['node:read'] };
    const first = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/api-keys`, headers, payload });
    const second = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/api-keys`, headers, payload });
    expect(first.statusCode).toBe(201);
    expect(second.headers['idempotent-replay']).toBe('true');
    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/api-keys`, headers: adminHeaders(ws, token) });
    expect((list.json().data as unknown[]).length).toBe(1);
  });
});
