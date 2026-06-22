import type { Candidate, ConflictCard } from '@repo/conflicts';
import { PgConflictStore } from '@repo/conflicts-pg';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('conflict routes (integration, 052 US1)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let store: PgConflictStore;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgConflictStore(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'member' });
  const hRole = (ws: string, account: string, role: string) => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const cand = (value: string, author: string): Candidate<string> => ({
    value,
    author,
    device: 'd',
    at: '2026-06-15T00:00:00.000Z',
    clientId: author,
  });

  const seed = (ws: string, node: string, over: Partial<ConflictCard<string>> = {}): Promise<ConflictCard<string>> =>
    store.upsertOpen({
      id: uuidv7(),
      workspaceId: ws,
      nodeId: node,
      field: 'status',
      candidates: [cand('done', 'alice'), cand('blocked', 'bob')],
      owner: 'alice',
      status: 'open',
      createdAt: new Date().toISOString(),
      ...over,
    });

  it('lists open cards with both candidate values + owner (Acc 1)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    await seed(ws, node);
    const res = await app.inject({ method: 'GET', url: '/v1/conflicts', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const cards = res.json().data as ConflictCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.field).toBe('status');
    expect(cards[0]!.owner).toBe('alice');
    expect(cards[0]!.candidates.map((c) => c.value)).toEqual(['done', 'blocked']);
    expect(cards[0]!.status).toBe('open');
  });

  it('status filter excludes resolved from open and includes it in all (Acc 4)', async () => {
    const ws = await newWs();
    const n1 = await newNode(ws);
    const n2 = await newNode(ws);
    await seed(ws, n1);
    const c2 = await seed(ws, n2);
    await store.resolveIfOpen(ws, c2.id, { value: 'blocked', resolvedBy: 'alice', choice: 'theirs', at: 't' });

    const open = (await app.inject({ method: 'GET', url: '/v1/conflicts?status=open', headers: h(ws) })).json().data;
    expect(open).toHaveLength(1);
    const all = (await app.inject({ method: 'GET', url: '/v1/conflicts?status=all', headers: h(ws) })).json().data;
    expect(all).toHaveLength(2);
    const resolved = (await app.inject({ method: 'GET', url: '/v1/conflicts?status=resolved', headers: h(ws) })).json()
      .data;
    expect(resolved).toHaveLength(1);
  });

  it('durability: a seeded card survives a fresh app instance ("restart") (Acc 2 / SC-002)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);

    // A second app over a fresh connection, as if the server had restarted.
    const app2 = buildApp({ pool: createTestPool() });
    await app2.ready();
    try {
      const cards = (await app2.inject({ method: 'GET', url: '/v1/conflicts', headers: h(ws) })).json().data as
        ConflictCard[];
      expect(cards.map((c) => c.id)).toContain(card.id);
    } finally {
      await app2.close();
    }
  });

  it('resolve flips status + records resolver/choice/value/timestamp (Acc 3)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);
    const resolver = uuidv7();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: hRole(ws, resolver, 'member'),
      payload: { choice: 'theirs' },
    });
    expect(res.statusCode).toBe(200);
    const resolved = res.json().data as ConflictCard;
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolution?.resolvedBy).toBe(resolver);
    expect(resolved.resolution?.choice).toBe('theirs');
    expect(typeof resolved.resolution?.at).toBe('string');

    // Audit row written exactly once.
    const audit = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM audit_log WHERE workspace_id=$1 AND action='conflict.resolved'`,
      [ws],
    );
    expect(Number(audit.rows[0]!.n)).toBe(1);

    // No longer in the open filter.
    const open = (await app.inject({ method: 'GET', url: '/v1/conflicts?status=open', headers: h(ws) })).json().data;
    expect(open).toHaveLength(0);
  });

  it('a merge value outside the candidate set is recorded verbatim (edge case)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(ws),
      payload: { choice: 'merge', value: 'in_review' },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json().data as ConflictCard).resolution?.value).toBe('in_review');
  });

  it('a merge with no value is VALIDATION_FAILED (422), never a 500', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(ws),
      payload: { choice: 'merge' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('dedup keeps exactly one card for a repeated conflict (Acc 7 / SC-003)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    await seed(ws, node);
    await seed(ws, node, { candidates: [cand('done', 'alice'), cand('in_review', 'carol')] });
    const cards = (await app.inject({ method: 'GET', url: '/v1/conflicts', headers: h(ws) })).json().data as
      ConflictCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.candidates.map((c) => c.value)).toEqual(['done', 'blocked', 'in_review']);
  });

  it('cross-workspace list never returns another workspace card (Acc 5 / SC-005)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await seed(wsA, await newNode(wsA));
    const cards = (await app.inject({ method: 'GET', url: '/v1/conflicts', headers: h(wsB) })).json().data;
    expect(cards).toHaveLength(0);
  });

  it('cross-workspace resolve returns NOT_FOUND, never a 500, and writes no resolution (Acc 6 / SC-005/SC-009)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const card = await seed(wsA, await newNode(wsA));
    const res = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(wsB),
      payload: { choice: 'theirs' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    // Card in wsA is untouched.
    expect((await store.getInWorkspace(wsA, card.id))?.status).toBe('open');
  });

  it('a guest is forbidden from reading the inbox (FR-008/FR-009)', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/conflicts',
      headers: hRole(ws, uuidv7(), 'guest'),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('an empty inbox returns a success envelope, not an error (edge case)', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/conflicts', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
  });

  it('a bad status filter is VALIDATION_FAILED (422), never a 500', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/conflicts?status=bogus', headers: h(ws) });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });
});
