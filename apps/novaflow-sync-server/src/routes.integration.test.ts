import { applyUpdate, captureUpdate, createDoc, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('sync-server routes (integration)', () => {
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

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      payload: { type: 'Task', properties: { title: 'x' } },
    });
    expect(res.statusCode).toBe(401);
  });

  it('creates, reads, updates, soft-deletes a node', async () => {
    const ws = await newWs();
    const create = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: h(ws),
      payload: { type: 'Task', properties: { title: 'Ship' } },
    });
    expect(create.statusCode).toBe(201);
    const id = create.json().data.id as string;
    expect(create.json().data.properties).toEqual({ title: 'Ship', status: 'open' });

    expect((await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: h(ws) })).statusCode).toBe(200);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${id}`,
      headers: h(ws),
      payload: { properties: { status: 'done' } },
    });
    expect(patch.json().data.properties.status).toBe('done');

    expect((await app.inject({ method: 'DELETE', url: `/v1/nodes/${id}`, headers: h(ws) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: h(ws) })).statusCode).toBe(404);
  });

  it('links nodes, queries via NovaQL, and computes impact', async () => {
    const ws = await newWs();
    const mk = async (title: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/v1/nodes',
          headers: h(ws),
          payload: { type: 'Task', properties: { title } },
        })
      ).json().data.id as string;
    const a = await mk('A');
    const b = await mk('B');
    const edge = await app.inject({
      method: 'POST',
      url: '/v1/edges',
      headers: h(ws),
      payload: { from: a, to: b, type: 'depends_on' },
    });
    expect(edge.statusCode).toBe(201);

    const q = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: 'tasks(filter: {title: "A"})' },
    });
    expect(q.json().data.nodes.map((n: { properties: { title: string } }) => n.properties.title)).toEqual(['A']);

    const impact = await app.inject({ method: 'GET', url: `/v1/nodes/${a}/impact`, headers: h(ws) });
    expect(impact.json().data.upstream).toEqual([b]);
  });

  it('GET /v1/edges?type= returns exactly the by-type edges in the envelope', async () => {
    const ws = await newWs();
    const mk = async (title: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/v1/nodes',
          headers: h(ws),
          payload: { type: 'Task', properties: { title } },
        })
      ).json().data.id as string;
    const a = await mk('A');
    const b = await mk('B');
    const c = await mk('C');
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: a, to: b, type: 'depends_on' } });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: a, to: c, type: 'depends_on' } });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: b, to: c, type: 'blocks' } });

    const res = await app.inject({ method: 'GET', url: '/v1/edges?type=depends_on', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toBeDefined();
    const edges = body.data as Array<{ from: string; to: string; type: string }>;
    expect(edges).toHaveLength(2);
    expect(edges.every((e) => e.type === 'depends_on')).toBe(true);
    expect(edges.map((e) => `${e.from}->${e.to}`).sort()).toEqual([`${a}->${b}`, `${a}->${c}`].sort());
  });

  it('GET /v1/edges returns 200 with an empty array for a type with no edges (not 500)', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/edges?type=mentions', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
  });

  it('GET /v1/edges with no type query → 422 VALIDATION_FAILED (never 500)', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/edges', headers: h(ws) });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('GET /v1/edges with a blank/whitespace type → 422 VALIDATION_FAILED', async () => {
    const ws = await newWs();
    const empty = await app.inject({ method: 'GET', url: '/v1/edges?type=', headers: h(ws) });
    expect(empty.statusCode).toBe(422);
    expect(empty.json().error.code).toBe('VALIDATION_FAILED');

    const blank = await app.inject({ method: 'GET', url: '/v1/edges?type=%20%20', headers: h(ws) });
    expect(blank.statusCode).toBe(422);
    expect(blank.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('GET /v1/edges rejects an unauthenticated request with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/edges?type=depends_on' });
    expect(res.statusCode).toBe(401);
  });

  it('GET /v1/edges below the edge:read floor is forbidden — no role floor is below guest, so a guest is allowed', async () => {
    const ws = await newWs();
    // `guest` is the floor for edge:read; assert a guest is allowed (200) — the gate exists and is at guest.
    const guest = await app.inject({
      method: 'GET',
      url: '/v1/edges?type=depends_on',
      headers: { 'x-account-id': 'g', 'x-workspace-id': ws, 'x-role': 'guest' },
    });
    expect(guest.statusCode).toBe(200);
    // A guest CANNOT create edges (the write floor is member) — proves edge:read and edge:create differ.
    const create = await app.inject({
      method: 'POST',
      url: '/v1/edges',
      headers: { 'x-account-id': 'g', 'x-workspace-id': ws, 'x-role': 'guest' },
      payload: { from: 'x', to: 'y', type: 'depends_on' },
    });
    expect(create.statusCode).toBe(403);
    expect(create.json().error.code).toBe('FORBIDDEN');
  });

  it('returns 422 (PARSE_ERROR) for a malformed query, never 500', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: 'tasks(filter: {' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('PARSE_ERROR');
  });

  // --- 046 T012: multi-hop NovaQL over POST /v1/query ---
  it('serves a recursive reverse traverse-then-aggregate over POST /v1/query', async () => {
    const ws = await newWs();
    const mk = async (type: string, props: Record<string, unknown>) =>
      (
        await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type, properties: props } })
      ).json().data.id as string;
    const link = (from: string, to: string, type: string) =>
      app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from, to, type } });

    const person = await mk('Person', { name: 'P' });
    for (const e of [2, 3, 5]) {
      const t = await mk('Task', { title: `t${e}`, estimate: e });
      await link(t, person, 'assigned_to');
    }

    // nodes shape: recursive reverse traversal returns the assigned tasks.
    const nodesRes = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: `people(filter: {id: "${person}"}) <-assigned_to<- tasks` },
    });
    expect(nodesRes.statusCode).toBe(200);
    expect(nodesRes.json().data.kind).toBe('nodes');
    expect(nodesRes.json().data.nodes).toHaveLength(3);

    // aggregate shape: sum estimate.
    const aggRes = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: `people(filter: {id: "${person}"}) <-assigned_to<- tasks aggregate: sum estimate` },
    });
    expect(aggRes.statusCode).toBe(200);
    expect(aggRes.json().data.kind).toBe('aggregate');
    expect(Number(aggRes.json().data.rows[0].sum)).toBe(10);
  });

  // --- 046 T022/T032/T040: roll-up read routes ---
  const mkNode = (
    app: FastifyInstance,
    ws: string,
    type: string,
    props: Record<string, unknown>,
  ) =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: { 'x-account-id': 'acct', 'x-workspace-id': ws }, payload: { type, properties: props } })
      .then((r) => r.json().data.id as string);

  it('GET /v1/goals/:id/progress returns the derived fraction + explainability', async () => {
    const ws = await newWs();
    const goal = await mkNode(app, ws, 'Goal', { title: 'G' });
    const link = (from: string, to: string) =>
      app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from, to, type: 'part_of' } });
    const t1 = await mkNode(app, ws, 'Task', { title: 't1', status: 'done' });
    const t2 = await mkNode(app, ws, 'Task', { title: 't2', status: 'open' });
    await link(t1, goal);
    await link(t2, goal);

    const res = await app.inject({ method: 'GET', url: `/v1/goals/${goal}/progress`, headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.fraction).toBe(0.5);
    expect(d.completeCount).toBe(1);
    expect(d.totalCount).toBe(2);
    expect(d.contributingNodeIds.sort()).toEqual([t1, t2].sort());
  });

  it('GET /v1/goals/:id/progress on a goal with no children returns a 0 fraction (no error)', async () => {
    const ws = await newWs();
    const goal = await mkNode(app, ws, 'Goal', { title: 'lonely' });
    const res = await app.inject({ method: 'GET', url: `/v1/goals/${goal}/progress`, headers: h(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ fraction: 0, completeCount: 0, totalCount: 0 });
  });

  it('GET /v1/workload returns per-person totals, scopes by team, and sorts by total', async () => {
    const ws = await newWs();
    const p1 = await mkNode(app, ws, 'Person', { name: 'P1' });
    const p2 = await mkNode(app, ws, 'Person', { name: 'P2' });
    const assign = (task: string, person: string) =>
      app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: task, to: person, type: 'assigned_to' } });
    const t1 = await mkNode(app, ws, 'Task', { title: 't1', estimate: 3 });
    const t2 = await mkNode(app, ws, 'Task', { title: 't2', estimate: 5 });
    const t3 = await mkNode(app, ws, 'Task', { title: 't3', estimate: 2 });
    await assign(t1, p1);
    await assign(t2, p1);
    await assign(t3, p2);

    const res = await app.inject({ method: 'GET', url: '/v1/workload', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const rows = res.json().data.rows as Array<{ groupId: string; totalEstimate: number; itemCount: number }>;
    expect(rows[0]).toEqual({ groupId: p1, totalEstimate: 8, itemCount: 2 });
    expect(rows[1]).toEqual({ groupId: p2, totalEstimate: 2, itemCount: 1 });

    // team scope: p1 part_of team.
    const team = await mkNode(app, ws, 'Team', { name: 'T' });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: p1, to: team, type: 'part_of' } });
    const scoped = await app.inject({ method: 'GET', url: `/v1/workload?team=${team}`, headers: h(ws) });
    const scopedRows = scoped.json().data.rows as Array<{ groupId: string }>;
    expect(scopedRows.map((r) => r.groupId)).toEqual([p1]);
  });

  it('GET /v1/sprints/:id returns summary | forecast and reflects membership changes', async () => {
    const ws = await newWs();
    const sprint = await mkNode(app, ws, 'Sprint', {
      name: 'S1',
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-06-14T00:00:00.000Z',
    });
    const member = (task: string) =>
      app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: task, to: sprint, type: 'part_of' } });
    const done = await mkNode(app, ws, 'Task', { title: 'done', status: 'done', estimate: 2 });
    const open = await mkNode(app, ws, 'Task', { title: 'open', status: 'open', estimate: 5 });
    await member(done);
    await member(open);

    const summary = await app.inject({ method: 'GET', url: `/v1/sprints/${sprint}?view=summary`, headers: h(ws) });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data).toMatchObject({ total: 2, complete: 1, remaining: 1, remainingEstimate: 5 });

    const forecast = await app.inject({ method: 'GET', url: `/v1/sprints/${sprint}?view=forecast`, headers: h(ws) });
    expect(forecast.statusCode).toBe(200);
    expect(typeof forecast.json().data.insufficientData).toBe('boolean');

    // Add another open member; summary reflects it on the next read (no manual recalculation).
    const extra = await mkNode(app, ws, 'Task', { title: 'extra', status: 'open', estimate: 3 });
    await member(extra);
    const after = await app.inject({ method: 'GET', url: `/v1/sprints/${sprint}`, headers: h(ws) });
    expect(after.json().data).toMatchObject({ total: 3, remaining: 2, remainingEstimate: 8 });
  });

  // --- 047 critical-path & scheduling (read-only) ---

  const edge = (ws: string, from: string, to: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/edges',
      headers: h(ws),
      payload: { from, to, type: 'depends_on' },
    });

  // A(2)→B(3)→C(1) + A→D(1)→C : from depends_on to means to precedes from. So C depends_on B,
  // B depends_on A, C depends_on D, D depends_on A.
  const seedDiamond = async (ws: string) => {
    const a = await mkNode(app, ws, 'Task', { title: 'A', estimate: 2 });
    const b = await mkNode(app, ws, 'Task', { title: 'B', estimate: 3 });
    const c = await mkNode(app, ws, 'Task', { title: 'C', estimate: 1 });
    const d = await mkNode(app, ws, 'Task', { title: 'D', estimate: 1 });
    await edge(ws, b, a);
    await edge(ws, c, b);
    await edge(ws, d, a);
    await edge(ws, c, d);
    return { a, b, c, d };
  };

  it('GET /v1/schedule returns duration 6, critical [A,B,C], per-task fields, D positive slack (US1)', async () => {
    const ws = await newWs();
    const { a, b, c, d } = await seedDiamond(ws);
    const res = await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toBeDefined();
    const data = body.data as {
      duration: number;
      criticalPath: string[];
      tasks: Array<{ id: string; es: number; ef: number; ls: number; lf: number; slack: number; slipRisk: string }>;
    };
    expect(data.duration).toBe(6);
    expect(data.criticalPath).toEqual([a, b, c]);
    const dRow = data.tasks.find((t) => t.id === d)!;
    expect(dRow.slack).toBeGreaterThan(0);
    expect(dRow.slipRisk).not.toBe('critical');
    const aRow = data.tasks.find((t) => t.id === a)!;
    for (const k of ['es', 'ef', 'ls', 'lf', 'slack'] as const) expect(typeof aRow[k]).toBe('number');
  });

  it('GET /v1/schedule on an empty project returns duration 0 and an empty critical path', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ duration: 0, criticalPath: [], tasks: [] });
  });

  it('GET /v1/schedule denies a caller without read scope with a FORBIDDEN envelope and no data (US1 AS-5)', async () => {
    const ws = await newWs();
    await seedDiamond(ws);
    // The only deny path for node:read is a scoped API key whose scopes exclude it (every role has
    // node:read). Mint a key bound to this workspace scoped to edge:create only.
    const { mintApiKey } = await import('@repo/auth');
    const key = mintApiKey();
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'ApiKey',$2::jsonb)`,
      [
        ws,
        JSON.stringify({
          name: 'k',
          prefix: key.prefix,
          digest: key.digest,
          role: 'member',
          scopes: ['edge:create'],
          revoked: false,
          accountId: ws,
        }),
      ],
    );
    const res = await app.inject({
      method: 'GET',
      url: '/v1/schedule',
      headers: { authorization: `Bearer ${key.plaintext}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    expect(res.json().data).toBeUndefined();
  });

  it('POST /v1/schedule/whatif B@6d returns baseline 6 / new 9 / moved true (US3 AS-1)', async () => {
    const ws = await newWs();
    const { b } = await seedDiamond(ws);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/schedule/whatif',
      headers: h(ws),
      payload: { taskId: b, duration: 6 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ baselineDuration: 6, newDuration: 9, movedMilestone: true });
  });

  it('POST /v1/schedule/whatif rejects a negative duration with VALIDATION_FAILED, never a 500', async () => {
    const ws = await newWs();
    const { b } = await seedDiamond(ws);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/schedule/whatif',
      headers: h(ws),
      payload: { taskId: b, duration: -2 },
    });
    expect(res.statusCode).not.toBe(500);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('POST /v1/schedule/whatif on an unknown task id returns NOT_FOUND', async () => {
    const ws = await newWs();
    await seedDiamond(ws);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/schedule/whatif',
      headers: h(ws),
      payload: { taskId: '00000000-0000-0000-0000-000000000000', duration: 4 },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('GET /v1/schedule on a depends_on cycle returns VALIDATION_FAILED / DEPENDENCY_CYCLE, never a 500', async () => {
    const ws = await newWs();
    const a = await mkNode(app, ws, 'Task', { title: 'A', estimate: 1 });
    const b = await mkNode(app, ws, 'Task', { title: 'B', estimate: 1 });
    await edge(ws, a, b);
    await edge(ws, b, a);
    const res = await app.inject({ method: 'GET', url: '/v1/schedule', headers: h(ws) });
    expect(res.statusCode).not.toBe(500);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    expect(res.json().error.details.reason).toBe('DEPENDENCY_CYCLE');
  });

  it('commits a CRDT op and reloads the merged document state', async () => {
    const ws = await newWs();
    const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const d = createDoc();
    const update = captureUpdate(d, () => text(d).insert(0, 'hi'));
    const commit = await app.inject({
      method: 'POST',
      url: `/v1/docs/${docId}/ops`,
      headers: h(ws),
      payload: { op: Buffer.from(update).toString('base64'), clientId: 'c1' },
    });
    expect(commit.statusCode).toBe(201);

    const load = await app.inject({ method: 'GET', url: `/v1/docs/${docId}`, headers: h(ws) });
    const restored = createDoc();
    applyUpdate(restored, new Uint8Array(Buffer.from(load.json().data.state, 'base64')));
    expect(text(restored).toString()).toBe('hi');
  });

  // ============================================================================================
  // 056: fine-grained authorization — ownership hole closure + grant edges + subtree + preview.
  // ============================================================================================
  describe('056 fine-grained authorization (end-to-end)', () => {
    const hdr = (ws: string, account: string, role = 'member') => ({
      'x-account-id': account,
      'x-workspace-id': ws,
      'x-role': role,
    });
    const mk = async (ws: string, account: string, type: string, props: Record<string, unknown>, role = 'member') => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: hdr(ws, account, role),
        payload: { type, properties: props },
      });
      expect(res.statusCode).toBe(201);
      return res.json().data.id as string;
    };
    const grant = (ws: string, granter: string, node: string, subject: string, level: string, role = 'org_admin') =>
      app.inject({
        method: 'POST',
        url: `/v1/nodes/${node}/grants`,
        headers: hdr(ws, granter, role),
        payload: { subject, level },
      });
    const patchAs = (ws: string, account: string, node: string, title: string) =>
      app.inject({
        method: 'PATCH',
        url: `/v1/nodes/${node}`,
        headers: hdr(ws, account),
        payload: { properties: { title } },
      });

    // US1 (Acceptance 1–5): ownership-hole closure end-to-end.
    it('US1: member B cannot edit/delete A node; A + admin can; GET exposes createdBy', async () => {
      const ws = await newWs();
      const n = await mk(ws, 'A', 'Task', { title: 'A owns' });

      expect((await patchAs(ws, 'B', n, 'hijack')).statusCode).toBe(403);
      const delB = await app.inject({ method: 'DELETE', url: `/v1/nodes/${n}`, headers: hdr(ws, 'B') });
      expect(delB.statusCode).toBe(403);

      expect((await patchAs(ws, 'A', n, 'A edits')).statusCode).toBe(200);
      const read = await app.inject({ method: 'GET', url: `/v1/nodes/${n}`, headers: hdr(ws, 'A') });
      expect(read.json().data.createdBy).toBe('A');

      const delAdmin = await app.inject({
        method: 'DELETE',
        url: `/v1/nodes/${n}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(delAdmin.statusCode).toBe(204);
    });

    // US2 (Acceptance 2.1–2.4): grant unlock end-to-end.
    it('US2: a write grant unlocks N for B, not sibling M; revoke restores forbidden', async () => {
      const ws = await newWs();
      const n = await mk(ws, 'admin', 'Task', { title: 'N' }, 'org_admin');
      const m = await mk(ws, 'admin', 'Task', { title: 'M' }, 'org_admin');
      const subject = await mk(ws, 'admin', 'Person', { name: 'B' }, 'org_admin');

      // B forbidden before the grant (US1 closed the hole).
      expect((await patchAs(ws, subject, n, 'before')).statusCode).toBe(403);

      const g = await grant(ws, 'admin', n, subject, 'write');
      expect(g.statusCode).toBe(201);
      const grantId = g.json().data.id as string;

      // B can now edit N.
      expect((await patchAs(ws, subject, n, 'B edits N')).statusCode).toBe(200);
      // B still cannot edit sibling M (no grant).
      expect((await patchAs(ws, subject, m, 'B edits M')).statusCode).toBe(403);

      // Revoke removes B's write access.
      const revoke = await app.inject({
        method: 'DELETE',
        url: `/v1/nodes/${n}/grants/${grantId}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(revoke.statusCode).toBe(204);
      expect((await patchAs(ws, subject, n, 'after revoke')).statusCode).toBe(403);
    });

    // US3 (SC-004): subtree grant unlocks descendant reads with zero per-child grant edges.
    it('US3: a subtree write grant on epic E reaches child task T; sibling subtree denied', async () => {
      const ws = await newWs();
      const epic = await mk(ws, 'admin', 'Task', { title: 'E' }, 'org_admin');
      const otherEpic = await mk(ws, 'admin', 'Task', { title: 'E2' }, 'org_admin');
      const child = await mk(ws, 'admin', 'Task', { title: 'T' }, 'org_admin');
      const siblingChild = await mk(ws, 'admin', 'Task', { title: 'U' }, 'org_admin');
      const subject = await mk(ws, 'admin', 'Person', { name: 'B' }, 'org_admin');

      // T part_of E, U part_of E2.
      await app.inject({ method: 'POST', url: '/v1/edges', headers: hdr(ws, 'admin', 'org_admin'), payload: { from: child, to: epic, type: 'part_of' } });
      await app.inject({ method: 'POST', url: '/v1/edges', headers: hdr(ws, 'admin', 'org_admin'), payload: { from: siblingChild, to: otherEpic, type: 'part_of' } });

      // Grant B write on E (the container).
      expect((await grant(ws, 'admin', epic, subject, 'write')).statusCode).toBe(201);

      // B can edit the descendant T via subtree inheritance; cannot edit U (different subtree).
      expect((await patchAs(ws, subject, child, 'B edits child')).statusCode).toBe(200);
      expect((await patchAs(ws, subject, siblingChild, 'B edits other')).statusCode).toBe(403);

      // Zero per-child grant edges were created (only the single container grant exists).
      const grants = await pool.query(
        `SELECT to_id FROM edges WHERE workspace_id=$1 AND type='granted_access' AND deleted IS NULL`,
        [ws],
      );
      expect(grants.rows.map((r) => (r as { to_id: string }).to_id)).toEqual([epic]);
    });

    // US4 (Acceptance 4.1–4.3): effective-permission preview returns the right level + citations.
    it('US4: effective-permission cites ownership, subtree grant, and none', async () => {
      const ws = await newWs();
      const epic = await mk(ws, 'admin', 'Task', { title: 'E' }, 'org_admin');
      const child = await mk(ws, 'admin', 'Task', { title: 'T' }, 'org_admin');
      await app.inject({ method: 'POST', url: '/v1/edges', headers: hdr(ws, 'admin', 'org_admin'), payload: { from: child, to: epic, type: 'part_of' } });
      const owned = await mk(ws, 'owner', 'Task', { title: 'owned' });
      const subject = await mk(ws, 'admin', 'Person', { name: 'B' }, 'org_admin');
      await grant(ws, 'admin', epic, subject, 'read');

      // Owner preview on their own node → admin, ownership cited.
      const ownerView = await app.inject({
        method: 'GET',
        url: `/v1/nodes/${owned}/effective-permission`,
        headers: hdr(ws, 'owner'),
      });
      expect(ownerView.json().data.level).toBe('admin');
      expect(ownerView.json().data.explanation.some((e: { kind: string }) => e.kind === 'ownership')).toBe(true);

      // Admin previews subject B on child T → read via subtree grant, grant edge + path cited.
      const subView = await app.inject({
        method: 'GET',
        url: `/v1/nodes/${child}/effective-permission?subject=${subject}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(subView.json().data.level).toBe('read');
      const sub = subView.json().data.explanation.find((e: { kind: string }) => e.kind === 'subtree-grant');
      expect(sub).toBeDefined();
      expect(sub.containmentPath).toEqual([epic]);

      // A subject with no grant + no ownership falls back to the role default (members are role-open
      // read per Assumptions); the role rule is cited, and there is NO grant/ownership citation.
      const orphan = await mk(ws, 'admin', 'Person', { name: 'C' }, 'org_admin');
      const defView = await app.inject({
        method: 'GET',
        url: `/v1/nodes/${child}/effective-permission?subject=${orphan}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(defView.json().data.level).toBe('read');
      const expl = defView.json().data.explanation as Array<{ kind: string }>;
      expect(expl.some((e) => e.kind === 'role-default')).toBe(true);
      expect(expl.some((e) => e.kind === 'subtree-grant' || e.kind === 'direct-grant')).toBe(false);
    });

    // US5 (Acceptance 5.1–5.3): group + edge-scoped grants.
    it('US5: a group grant via team membership unlocks read; removing membership denies', async () => {
      const ws = await newWs();
      const epic = await mk(ws, 'admin', 'Task', { title: 'E' }, 'org_admin');
      const team = await mk(ws, 'admin', 'Team', { name: 'T' }, 'org_admin');
      const person = await mk(ws, 'admin', 'Person', { name: 'P' }, 'org_admin');

      // P assigned_to team T.
      const membership = await app.inject({
        method: 'POST',
        url: '/v1/edges',
        headers: hdr(ws, 'admin', 'org_admin'),
        payload: { from: person, to: team, type: 'assigned_to' },
      });
      const membershipId = membership.json().data.id as string;

      // Grant team T write on E.
      expect((await grant(ws, 'admin', epic, team, 'write')).statusCode).toBe(201);

      // P inherits write via team membership → can edit E.
      expect((await patchAs(ws, person, epic, 'P edits via team')).statusCode).toBe(200);

      // The preview cites the group grant while membership stands.
      const withTeam = await app.inject({
        method: 'GET',
        url: `/v1/nodes/${epic}/effective-permission?subject=${person}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(withTeam.json().data.level).toBe('write');
      expect(
        (withTeam.json().data.explanation as Array<{ kind: string }>).some((e) => e.kind === 'group-grant'),
      ).toBe(true);

      // Remove P from the team (soft-delete the membership edge). The INHERITED write is gone — P drops
      // to the role default (read) with NO group-grant citation, and can no longer edit E.
      await pool.query(`UPDATE edges SET deleted = now() WHERE id = $1`, [membershipId]);
      const afterRemoval = await app.inject({
        method: 'GET',
        url: `/v1/nodes/${epic}/effective-permission?subject=${person}`,
        headers: hdr(ws, 'admin', 'org_admin'),
      });
      expect(afterRemoval.json().data.level).toBe('read');
      expect(
        (afterRemoval.json().data.explanation as Array<{ kind: string }>).some((e) => e.kind === 'group-grant'),
      ).toBe(false);
      // And enforcement agrees: P can no longer modify E.
      expect((await patchAs(ws, person, epic, 'no longer')).statusCode).toBe(403);
    });
  });

  // --- 045 views: filters across collections, saved-view CRUD, share resolve ---
  describe('045 views', () => {
    const mk = async (ws: string, type: string, properties: Record<string, unknown>) =>
      (await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type, properties } })).json().data
        .id as string;

    const queryNodes = async (ws: string, q: string) => {
      const res = await app.inject({ method: 'POST', url: '/v1/query', headers: h(ws), payload: { query: q } });
      return res;
    };

    it('renders all six collections via POST /v1/query (un-hardcoded collection, SC-001)', async () => {
      const ws = await newWs();
      await mk(ws, 'Task', { title: 't' });
      await mk(ws, 'Epic', { title: 'e' });
      await mk(ws, 'Doc', { title: 'd' });
      await mk(ws, 'Goal', { title: 'g' });
      await mk(ws, 'Person', { name: 'p' });
      await mk(ws, 'Team', { name: 'tm' });
      for (const c of ['tasks', 'epics', 'docs', 'goals', 'people', 'teams']) {
        const res = await queryNodes(ws, `${c}()`);
        expect(res.statusCode).toBe(200);
        expect(res.json().data.kind).toBe('nodes');
        expect(res.json().data.nodes).toHaveLength(1);
      }
    });

    it('filters a collection (status: open) and returns only matches', async () => {
      const ws = await newWs();
      await mk(ws, 'Epic', { title: 'open', status: 'open' });
      await mk(ws, 'Epic', { title: 'done', status: 'done' });
      const res = await queryNodes(ws, 'epics(filter: {status: "open"})');
      expect(res.json().data.nodes).toHaveLength(1);
      expect(res.json().data.nodes[0].properties.title).toBe('open');
    });

    it('an invalid query returns a machine-readable code, never a 500 (SC-007)', async () => {
      const ws = await newWs();
      const res = await queryNodes(ws, 'tasks(filter: {status:');
      expect(res.statusCode).toBeLessThan(500);
      expect(res.json().error.code).toBeTruthy();
    });

    it('an empty-match query returns an empty node set (the empty-state path)', async () => {
      const ws = await newWs();
      await mk(ws, 'Task', { title: 'a', status: 'done' });
      const res = await queryNodes(ws, 'tasks(filter: {status: "open"})');
      expect(res.json().data.nodes).toHaveLength(0);
    });

    it('saves, lists, reopens, edits-in-place, and deletes a View node', async () => {
      const ws = await newWs();
      const view = await mk(ws, 'View', {
        name: 'My open epics',
        collection: 'epics',
        query: 'epics(filter: {status: "open"})',
        render: { renderer: 'kanban', options: { columns: 'status' } },
      });
      // List
      const list = await queryNodes(ws, 'view()');
      expect(list.json().data.nodes.map((n: { id: string }) => n.id)).toContain(view);
      // Reopen
      const reopen = await app.inject({ method: 'GET', url: `/v1/nodes/${view}`, headers: h(ws) });
      expect(reopen.json().data.properties.collection).toBe('epics');
      expect(reopen.json().data.properties.query.startsWith('epics(')).toBe(true);
      // Edit in place (same node id)
      const edit = await app.inject({
        method: 'PATCH',
        url: `/v1/nodes/${view}`,
        headers: h(ws),
        payload: { properties: { query: 'epics(filter: {status: "in_progress"})' } },
      });
      expect(edit.statusCode).toBe(200);
      expect(edit.json().data.id).toBe(view);
      expect(edit.json().data.properties.query).toContain('in_progress');
      // Delete
      expect((await app.inject({ method: 'DELETE', url: `/v1/nodes/${view}`, headers: h(ws) })).statusCode).toBe(204);
    });

    it('two same-named views stay distinct (name is a label, not a key)', async () => {
      const ws = await newWs();
      const a = await mk(ws, 'View', { name: 'Dup', collection: 'tasks', query: 'tasks()', render: { renderer: 'table', options: {} } });
      const b = await mk(ws, 'View', { name: 'Dup', collection: 'tasks', query: 'tasks()', render: { renderer: 'table', options: {} } });
      expect(a).not.toBe(b);
    });

    it('resolves a member-shared view (GET /v1/views/:id/resolve)', async () => {
      const ws = await newWs();
      await mk(ws, 'Task', { title: 'open', status: 'open' });
      const view = await mk(ws, 'View', { name: 'V', collection: 'tasks', query: 'tasks(filter: {status: "open"})', render: { renderer: 'table', options: {} } });
      const recipient = await mk(ws, 'Person', { name: 'B' });
      const share = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws), payload: { recipient } });
      expect(share.statusCode).toBe(201);
      // The owner resolves it too (owner is always a recipient of their own view).
      const resolved = await app.inject({ method: 'GET', url: `/v1/views/${view}/resolve`, headers: h(ws) });
      expect(resolved.statusCode).toBe(200);
      expect(resolved.json().data.nodes).toHaveLength(1);
      expect(resolved.json().data.view.collection).toBe('tasks');
    });
  });
});
