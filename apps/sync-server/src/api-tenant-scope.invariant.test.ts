import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * API-TENANT-SCOPE (Art. II): the HTTP boundary enforces workspace isolation end-to-end — a
 * node created as workspace W is not readable, queryable, patchable, or deletable as another
 * workspace V.
 */
describe.skipIf(!hasTestDb)('API-TENANT-SCOPE: HTTP enforces workspace isolation', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });

  it('blocks cross-workspace read/query/patch/delete', async () => {
    const w = await newWs();
    const v = await newWs();
    const id = (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(w),
        payload: { type: 'Task', properties: { title: 'secret' } },
      })
    ).json().data.id as string;

    expect((await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: h(v) })).statusCode).toBe(404);

    const vQuery = await app.inject({ method: 'POST', url: '/v1/query', headers: h(v), payload: { query: 'tasks()' } });
    expect(vQuery.json().data.nodes).toEqual([]);

    const wQuery = await app.inject({ method: 'POST', url: '/v1/query', headers: h(w), payload: { query: 'tasks()' } });
    expect(wQuery.json().data.nodes).toHaveLength(1);

    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/v1/nodes/${id}`,
          headers: h(v),
          payload: { properties: { status: 'done' } },
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/v1/nodes/${id}`, headers: h(v) })).statusCode).toBe(404);
  });

  // NAMED SAFETY INVARIANT (040) at the HTTP boundary: edge reads never cross workspaces.
  it('GET /v1/edges never returns another workspace edges', async () => {
    const w = await newWs();
    const v = await newWs();
    const mk = async (ws: string, title: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/v1/nodes',
          headers: h(ws),
          payload: { type: 'Task', properties: { title } },
        })
      ).json().data.id as string;

    const w1 = await mk(w, 'w1');
    const w2 = await mk(w, 'w2');
    const v1 = await mk(v, 'v1');
    const v2 = await mk(v, 'v2');
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(w), payload: { from: w1, to: w2, type: 'depends_on' } });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(v), payload: { from: v1, to: v2, type: 'depends_on' } });

    const fromW = await app.inject({ method: 'GET', url: '/v1/edges?type=depends_on', headers: h(w) });
    const wEdges = fromW.json().data as Array<{ from: string; to: string; workspaceId: string }>;
    expect(wEdges).toHaveLength(1);
    expect(wEdges[0]!.from).toBe(w1);
    expect(wEdges.every((e) => e.workspaceId === w)).toBe(true);
    // v's edge is never reachable as w.
    expect(wEdges.some((e) => e.from === v1)).toBe(false);
  });
});

/**
 * INV-TENANT-UNDER-CREDENTIAL (SC-008, 041): a SESSION or API-KEY principal bound to workspace A
 * reads/queries/mutates 0 rows of workspace B; selecting a workspace with no membership is rejected.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-TENANT-UNDER-CREDENTIAL: credentials cannot cross workspaces', () => {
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

  const setup = async () => {
    const a = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    const b = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('B') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('u@test.dev') RETURNING id`)).rows[0]!.id;
    // The account is a member of A only.
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [a, acct]);
    const { PgSessionStore } = await import('@novaflow/auth');
    const token = (await new PgSessionStore(pool).issue(acct, 60_000)).token;
    return { a, b, acct, token };
  };

  it('a session principal for A cannot read or query workspace B', async () => {
    const { a, b, token } = await setup();
    // Create a node in A.
    const created = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': a },
      payload: { type: 'Task', properties: { title: 'in-A' } },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;

    // Selecting workspace B (no membership) resolves NO principal → 401.
    const readAsB = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${id}`,
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': b },
    });
    expect(readAsB.statusCode).toBe(401);

    // The node is invisible when scoped to A's own read of a B-id, too: query in A returns only A.
    const queryA = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': a },
      payload: { query: 'tasks()' },
    });
    expect(queryA.json().data.nodes).toHaveLength(1);
  });

  it('an API key for A cannot reach workspace B (cross-workspace key, FR-015)', async () => {
    const { a, b } = await setup();
    // Create a node in B (directly).
    const bNode = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'Task','{"title":"secret-B"}'::jsonb) RETURNING id`,
        [b],
      )
    ).rows[0]!.id;

    // Mint an API key node bound to workspace A with node:read scope.
    const { mintApiKey } = await import('@novaflow/auth');
    const key = mintApiKey();
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'ApiKey',$2::jsonb)`,
      [
        a,
        JSON.stringify({
          name: 'k',
          prefix: key.prefix,
          digest: key.digest,
          role: 'member',
          scopes: ['node:read'],
          revoked: false,
          accountId: a,
        }),
      ],
    );

    // The key is bound to A; it can never read B's node (404 — not in the key's workspace).
    const res = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${bNode}`,
      headers: { authorization: `Bearer ${key.plaintext}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
