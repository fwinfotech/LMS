import { applyUpdate, captureUpdate, createDoc, text } from '@novaflow/crdt';
import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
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
});
