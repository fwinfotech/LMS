import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-3 Exactly-once (Art. VI, SC-002): a retried follow / reaction / mention yields exactly ONE edge
 * and exactly ONE notification event. The natural-key unique indexes (0012) + the stable outbox dedup
 * keys collapse retries to a single effect with no notification storm.
 */
describe.skipIf(!hasTestDb)('INV-3: retried collaboration writes yield exactly one effect', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, enableRateLimit: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const addMember = async (ws: string, email: string, name: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$2) RETURNING id`, [email, name])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'member')`, [ws, id]);
    return id;
  };
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);

  it('INV-3 follow: rapid re-follow collapses to one live edge, no notification storm (FR-014)', async () => {
    const ws = await newWs();
    const a = await addMember(ws, 'a@x.com', 'A');
    const task = await mkTask(ws, a);
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/follow`, headers: h(ws, a) });
      expect(r.statusCode).toBe(201);
    }
    const live = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE to_id=$1 AND type='subscribed_to' AND properties->>'actor'=$2 AND deleted IS NULL`, [task, a]);
    expect(live.rows[0]!.n).toBe(1);
    // follow.created audit appended exactly once (subsequent follows reuse the edge).
    const audits = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM audit_log WHERE workspace_id=$1 AND action='follow.created'`, [ws]);
    expect(audits.rows[0]!.n).toBe(1);
  });

  it('INV-3 reaction: re-adding the same emoji is a no-op (one live edge) under retry (FR-020)', async () => {
    const ws = await newWs();
    const a = await addMember(ws, 'a@x.com', 'A');
    const task = await mkTask(ws, a);
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '👍' } });
      expect(r.statusCode).toBe(201);
    }
    const live = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE to_id=$1 AND type='reacted_to' AND properties->>'actor'=$2 AND properties->>'emoji'='👍' AND deleted IS NULL`, [task, a]);
    expect(live.rows[0]!.n).toBe(1);
    const audits = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM audit_log WHERE workspace_id=$1 AND action='reaction.added'`, [ws]);
    expect(audits.rows[0]!.n).toBe(1);
  });

  it('INV-3 mention: re-processing the same mention yields one edge and one outbox event (SC-002)', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const bob = await addMember(ws, 'bob@x.com', 'Bob');
    const task = await mkTask(ws, author);

    // Create with @Bob, then edit the body twice while still mentioning @Bob — the mention is re-processed
    // each save, but the edge + the outbox event must each remain exactly one.
    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'hi @Bob' } });
    const commentId = (c.json().data as { id: string }).id;
    await app.inject({ method: 'PATCH', url: `/v1/comments/${commentId}`, headers: h(ws, author), payload: { body: 'hi @Bob again' } });
    await app.inject({ method: 'PATCH', url: `/v1/comments/${commentId}`, headers: h(ws, author), payload: { body: 'still @Bob' } });

    const edges = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE from_id=$1 AND type='mentions' AND properties->>'recipient'=$2 AND deleted IS NULL`, [commentId, bob]);
    expect(edges.rows[0]!.n).toBe(1);
    const out = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM notification_outbox WHERE recipient_id=$1 AND reason='mention'`, [bob]);
    expect(out.rows[0]!.n).toBe(1);
  });
});
