import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { MemoryStorageAdapter } from '@novaflow/storage';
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

/**
 * INV-WORKSPACE-ISOLATION (roll-up routes) (046, FR-006, FR-030, SC-005; T051): every new roll-up
 * read route — /v1/goals/:id/progress, /v1/workload, /v1/sprints/:id — never returns or counts a
 * cross-workspace node, even with a foreign edge planted across the tenant boundary.
 */
describe.skipIf(!hasTestDb)('API-TENANT-SCOPE: roll-up routes never cross workspaces', () => {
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
  const mk = (ws: string, type: string, props: Record<string, unknown>) =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type, properties: props } })
      .then((r) => r.json().data.id as string);
  // A cross-workspace edge inserted directly (the API refuses to create one).
  const rawEdge = (ws: string, from: string, to: string, type: string) =>
    pool.query(
      `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, '{}'::jsonb)`,
      [ws, from, to, type],
    );

  it('goal progress never counts a foreign-workspace leaf', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const goal = await mk(wsA, 'Goal', { title: 'G' });
    const own = await mk(wsA, 'Task', { title: 'own', status: 'done' });
    await rawEdge(wsA, own, goal, 'part_of');
    const foreign = await mk(wsB, 'Task', { title: 'foreign', status: 'open' });
    await rawEdge(wsB, foreign, goal, 'part_of'); // foreign leaf via a wsB edge

    const res = await app.inject({ method: 'GET', url: `/v1/goals/${goal}/progress`, headers: h(wsA) });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.totalCount).toBe(1); // only the wsA leaf
    expect(d.fraction).toBe(1);
    expect(d.contributingNodeIds).not.toContain(foreign);
  });

  it('workload never sums foreign-workspace estimates', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const person = await mk(wsA, 'Person', { name: 'P' });
    const own = await mk(wsA, 'Task', { title: 'own', estimate: 4 });
    await rawEdge(wsA, own, person, 'assigned_to');
    const foreign = await mk(wsB, 'Task', { title: 'foreign', estimate: 1000 });
    await rawEdge(wsB, foreign, person, 'assigned_to');

    const res = await app.inject({ method: 'GET', url: '/v1/workload', headers: h(wsA) });
    const rows = res.json().data.rows as Array<{ groupId: string; totalEstimate: number }>;
    const row = rows.find((r) => r.groupId === person)!;
    expect(row.totalEstimate).toBe(4);
  });

  it('a sprint summary never counts a foreign-workspace member', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const sprint = await mk(wsA, 'Sprint', { name: 'S' });
    const own = await mk(wsA, 'Task', { title: 'own', status: 'open', estimate: 3 });
    await rawEdge(wsA, own, sprint, 'part_of');
    const foreign = await mk(wsB, 'Task', { title: 'foreign', status: 'open', estimate: 99 });
    await rawEdge(wsB, foreign, sprint, 'part_of');

    const res = await app.inject({ method: 'GET', url: `/v1/sprints/${sprint}`, headers: h(wsA) });
    expect(res.json().data).toMatchObject({ total: 1, remaining: 1, remainingEstimate: 3 });
  });
});

/**
 * INVARIANT INV-WORKSPACE-ISOLATION (058, Art. II, FR-005, SC-002): no attachment node, attached_to
 * edge, signed URL, listing, or removal crosses a workspace boundary. A cross-workspace target id or
 * attachment id responds as if it does not exist — no existence/content leak across the five routes.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-WORKSPACE-ISOLATION: attachment routes never cross workspaces', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let storage: MemoryStorageAdapter;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    storage = new MemoryStorageAdapter();
    app = buildApp({ pool, storage, enableReaper: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': 'u1', 'x-workspace-id': ws, 'x-role': 'member' });

  const mkTask = (ws: string) =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'T' } } })
      .then((r) => r.json().data.id as string);

  const attachReady = async (ws: string, target: string) => {
    const pre = (
      await app.inject({
        method: 'POST',
        url: '/v1/attachments',
        headers: h(ws),
        payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
      })
    ).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    return pre.attachmentId;
  };

  it('presign against a cross-workspace target responds as if it does not exist (Acc / SC-002)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const targetA = await mkTask(wsA);
    // Workspace B presigns against A's target id → 404 (no existence leak).
    const res = await app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: h(wsB),
      payload: { targetId: targetA, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
    });
    expect(res.statusCode).toBe(404);
    // No attachment node was created in B.
    const count = (await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='attachment' AND workspace_id=$1`, [wsB])).rows[0] as { n: number };
    expect(count.n).toBe(0);
  });

  it('finalize / download / remove of a cross-workspace attachment id is a 404', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const targetA = await mkTask(wsA);
    const att = await attachReady(wsA, targetA);

    expect((await app.inject({ method: 'POST', url: `/v1/attachments/${att}/finalize`, headers: h(wsB) })).statusCode).toBe(404);
    const dl = await app.inject({ method: 'POST', url: `/v1/attachments/${att}/download-url`, headers: h(wsB) });
    expect(dl.statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/v1/attachments/${att}`, headers: h(wsB) })).statusCode).toBe(404);
  });

  it('list of a cross-workspace entity returns 404 and never another workspace attachments', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const targetA = await mkTask(wsA);
    await attachReady(wsA, targetA);
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${targetA}/attachments`, headers: h(wsB) });
    expect(res.statusCode).toBe(404);
  });
});

/**
 * 057 T042 (SC-005, Art. II): a SCIM-token principal is bound to exactly one workspace and can never
 * read or mutate another workspace — provisioning with workspace A's token never reaches workspace B.
 */
describe.skipIf(!hasTestDb)('API-TENANT-SCOPE: a SCIM token cannot cross workspaces (SC-005)', () => {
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

  it('a User provisioned with A’s token is invisible to B; B’s token cannot read A’s scim_user', async () => {
    const { mintScimToken } = await import('@novaflow/scim');
    const wsA = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    const wsB = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('B') RETURNING id`)).rows[0]!.id;
    const tokA = mintScimToken();
    const tokB = mintScimToken();
    await pool.query(`INSERT INTO scim_connections(workspace_id, name, token_digest) VALUES($1,'a',$2)`, [wsA, tokA.digest]);
    await pool.query(`INSERT INTO scim_connections(workspace_id, name, token_digest) VALUES($1,'b',$2)`, [wsB, tokB.digest]);

    const sh = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/scim+json' });
    await app.inject({
      method: 'POST',
      url: '/v1/scim/v2/Users',
      headers: sh(tokA.token),
      payload: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'a@x.com', externalId: 'ext-shared' },
    });

    // B's token cannot see A's user (resolves in B's store only → 404, never another workspace's data).
    const cross = await app.inject({ method: 'GET', url: '/v1/scim/v2/Users/ext-shared', headers: sh(tokB.token) });
    expect(cross.statusCode).toBe(404);

    // Exactly one scim_user node exists, in A only.
    const inA = await pool.query(`SELECT count(*)::int AS n FROM nodes WHERE workspace_id=$1 AND type='scim_user'`, [wsA]);
    const inB = await pool.query(`SELECT count(*)::int AS n FROM nodes WHERE workspace_id=$1 AND type='scim_user'`, [wsB]);
    expect((inA.rows[0] as { n: number }).n).toBe(1);
    expect((inB.rows[0] as { n: number }).n).toBe(0);
  });
});
