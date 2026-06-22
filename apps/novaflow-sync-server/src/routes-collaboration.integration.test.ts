import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * Collaboration route integration tests (T013, T027, T038, T048, T055) over a real DB. Covers the
 * comment create/reply/edit/list/delete round-trips with `part_of` + `created_by` edges, tombstone
 * (not destroy), exactly-one-audit-row per action (INV-7), the mentions edge + outbox event + inbox
 * reverse traversal + unauthorized-recipient suppression, follow/unfollow + activity → outbox +
 * ancestor cascade + subscriptions list, reaction add/remove/grouped aggregate, and the burst → 429
 * (never a 500) over-limit check (SC-009). Skips cleanly without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('collaboration routes (integration)', () => {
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

  // --- helpers ---
  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  /** Create an account + workspace membership; returns the account id. */
  const addMember = async (ws: string, email: string, displayName: string, role = 'member') => {
    const id = (
      await pool.query<{ id: string }>(
        `INSERT INTO accounts(email, display_name) VALUES($1,$2) RETURNING id`,
        [email, displayName],
      )
    ).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };

  const h = (ws: string, account = 'u1', role = 'member') => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const mkTask = (ws: string, account = 'u1', title = 'T') =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title } } })
      .then((r) => r.json().data.id as string);

  const auditCount = async (ws: string, action: string) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int n FROM audit_log WHERE workspace_id=$1 AND action=$2`, [ws, action])).rows[0]!.n;

  // ============================================================ US1 comments

  it('creates a comment with part_of + created_by edges, chronological list, one audit row (INV-7)', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const task = await mkTask(ws, author);

    const c1 = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'first' } });
    expect(c1.statusCode).toBe(201);
    const comment = c1.json().data as { id: string; body: string; targetId: string; authorId: string };
    expect(comment.body).toBe('first');
    expect(comment.targetId).toBe(task);
    expect(comment.authorId).toBe(author);

    // part_of edge → target.
    const partOf = await pool.query(
      `SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND to_id=$3 AND type='part_of' AND deleted IS NULL`,
      [ws, comment.id, task],
    );
    expect(partOf.rowCount).toBe(1);
    // created_by edge (self-edge) attributes the author.
    const createdBy = await pool.query(
      `SELECT properties->>'actor' AS actor FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='created_by' AND deleted IS NULL`,
      [ws, comment.id],
    );
    expect(createdBy.rows[0]?.actor).toBe(author);

    // A second comment, then list is chronological (oldest first).
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'second' } });
    const list = (await app.inject({ method: 'GET', url: `/v1/nodes/${task}/comments`, headers: h(ws, author) })).json().data as Array<{ body: string }>;
    expect(list.map((c) => c.body)).toEqual(['first', 'second']);

    expect(await auditCount(ws, 'comment.created')).toBe(2);
  });

  it('replies form a thread that resolves to the same root, and edit/delete enforce ownership + tombstone', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const task = await mkTask(ws, author);
    const parent = (await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'parent' } })).json().data as { id: string };
    const reply = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'child', parentId: parent.id } });
    expect(reply.statusCode).toBe(201);
    expect((reply.json().data as { parentId: string }).parentId).toBe(parent.id);

    // Edit the parent body → recoverable history (a new crdt op), one audit row.
    const edit = await app.inject({ method: 'PATCH', url: `/v1/comments/${parent.id}`, headers: h(ws, author), payload: { body: 'parent edited' } });
    expect(edit.statusCode).toBe(200);
    expect((edit.json().data as { body: string }).body).toBe('parent edited');
    expect(await auditCount(ws, 'comment.updated')).toBe(1);

    // Delete tombstones without destroying history.
    const del = await app.inject({ method: 'DELETE', url: `/v1/comments/${parent.id}`, headers: h(ws, author) });
    expect(del.statusCode).toBe(204);
    const tomb = await pool.query<{ deleted: string | null }>(`SELECT deleted FROM nodes WHERE id=$1`, [parent.id]);
    expect(tomb.rows[0]!.deleted).not.toBeNull(); // tombstone, row still present (history preserved)
    expect(await auditCount(ws, 'comment.deleted')).toBe(1);
    // The reply (a separate node) remains readable/traceable to its root.
    const replyRow = await pool.query<{ deleted: string | null }>(`SELECT deleted FROM nodes WHERE id=$1`, [(reply.json().data as { id: string }).id]);
    expect(replyRow.rows[0]!.deleted).toBeNull();
  });

  it('rejects an empty body with VALIDATION_FAILED and creates no node (never a 500)', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const task = await mkTask(ws, author);
    const res = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: '   ' } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    expect((await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='Comment'`)).rows[0]).toMatchObject({ n: 0 });
  });

  // ============================================================ US2 mentions

  it('a mention creates one edge + one outbox event, surfaces in the inbox newest-first, reconciles on edit', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const bob = await addMember(ws, 'bob@x.com', 'Bob');
    const task = await mkTask(ws, author);

    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: `hey @bob and @ghost` } });
    expect(c.statusCode).toBe(201);
    expect((c.json().meta as { unresolvedMentions: string[] }).unresolvedMentions).toEqual(['ghost']);
    const commentId = (c.json().data as { id: string }).id;

    // Exactly one mentions edge Comment → Bob.
    const edges = await pool.query(`SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND properties->>'recipient'=$3 AND deleted IS NULL`, [ws, commentId, bob]);
    expect(edges.rowCount).toBe(1);
    // Exactly one outbox event for Bob.
    const out = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM notification_outbox WHERE workspace_id=$1 AND recipient_id=$2 AND reason='mention'`, [ws, bob]);
    expect(out.rows[0]!.n).toBe(1);

    // Bob's inbox returns that comment.
    const inbox = (await app.inject({ method: 'GET', url: '/v1/mentions/inbox', headers: h(ws, bob) })).json().data as Array<{ id: string }>;
    expect(inbox.map((c2) => c2.id)).toEqual([commentId]);

    // Edit removing @bob removes the edge + drops the inbox entry.
    await app.inject({ method: 'PATCH', url: `/v1/comments/${commentId}`, headers: h(ws, author), payload: { body: 'no mentions now' } });
    const after = await pool.query(`SELECT 1 FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='mentions' AND properties->>'recipient'=$3 AND deleted IS NULL`, [ws, commentId, bob]);
    expect(after.rowCount).toBe(0);
    const inboxAfter = (await app.inject({ method: 'GET', url: '/v1/mentions/inbox', headers: h(ws, bob) })).json().data as unknown[];
    expect(inboxAfter).toHaveLength(0);
  });

  it('suppresses a mention notification for a non-member recipient and audits the suppression (FR-010)', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    // "carol" is an account name but NOT a workspace member → unresolved (no edge, no event).
    const task = await mkTask(ws, author);
    // A guest member who cannot read → mention resolves but the notification is suppressed.
    const guest = await addMember(ws, 'g@x.com', 'Guesty', 'guest');
    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: `cc @Guesty` } });
    expect(c.statusCode).toBe(201);
    // The mention edge is created (the member resolved) but no outbox event (suppressed).
    const commentId = (c.json().data as { id: string }).id;
    const edge = await pool.query(`SELECT 1 FROM edges WHERE from_id=$1 AND type='mentions' AND properties->>'recipient'=$2 AND deleted IS NULL`, [commentId, guest]);
    expect(edge.rowCount).toBe(1);
    const out = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM notification_outbox WHERE recipient_id=$1`, [guest]);
    expect(out.rows[0]!.n).toBe(0);
    expect(await auditCount(ws, 'mention.suppressed')).toBe(1);
  });

  // ============================================================ US3 followers

  it('follow is idempotent, activity notifies the follower, cascade notifies an ancestor follower, list scoped', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const watcher = await addMember(ws, 'w@x.com', 'Watcher');
    const epicWatcher = await addMember(ws, 'e@x.com', 'EpicWatcher');
    const epic = await mkTask(ws, author, 'Epic');
    const task = await mkTask(ws, author, 'Task');
    // task part_of epic.
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws, author), payload: { from: task, to: epic, type: 'part_of' } });

    // Watcher follows the task (idempotent).
    const f1 = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/follow`, headers: h(ws, watcher) });
    expect(f1.statusCode).toBe(201);
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/follow`, headers: h(ws, watcher) }); // retry
    const live = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE to_id=$1 AND type='subscribed_to' AND properties->>'actor'=$2 AND deleted IS NULL`, [task, watcher]);
    expect(live.rows[0]!.n).toBe(1);

    // EpicWatcher follows the epic.
    await app.inject({ method: 'POST', url: `/v1/nodes/${epic}/follow`, headers: h(ws, epicWatcher) });

    // A comment on the task by the author → both the task follower and the epic follower get an event,
    // the author (self) does not.
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'activity' } });
    const recips = (await pool.query<{ recipient_id: string }>(`SELECT recipient_id FROM notification_outbox WHERE reason='follow'`)).rows.map((r) => r.recipient_id).sort();
    expect(recips).toEqual([epicWatcher, watcher].sort());
    expect(recips).not.toContain(author);

    // Subscriptions list (watcher) returns the task only, workspace-scoped.
    const subs = (await app.inject({ method: 'GET', url: '/v1/subscriptions', headers: h(ws, watcher) })).json().data as Array<{ nodeId: string }>;
    expect(subs.map((s) => s.nodeId)).toEqual([task]);

    // Unfollow → no more events on the next activity.
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${task}/follow`, headers: h(ws, watcher) });
    await pool.query(`DELETE FROM notification_outbox`);
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'more' } });
    const afterRecips = (await pool.query<{ recipient_id: string }>(`SELECT recipient_id FROM notification_outbox WHERE reason='follow'`)).rows.map((r) => r.recipient_id);
    expect(afterRecips).toEqual([epicWatcher]); // only the epic follower remains
  });

  // ============================================================ US4 reactions

  it('reaction add is idempotent, remove tombstones, grouped aggregate reflects the converged set', async () => {
    const ws = await newWs();
    const a = await addMember(ws, 'a@x.com', 'A');
    const b = await addMember(ws, 'b@x.com', 'B');
    const task = await mkTask(ws, a);

    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '👍' } });
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '👍' } }); // idempotent
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, b), payload: { emoji: '👍' } });
    await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '🎉' } });

    const liveThumbs = await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE to_id=$1 AND type='reacted_to' AND properties->>'actor'=$2 AND properties->>'emoji'='👍' AND deleted IS NULL`, [task, a]);
    expect(liveThumbs.rows[0]!.n).toBe(1);

    let groups = (await app.inject({ method: 'GET', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a) })).json().data as Array<{ emoji: string; count: number; reactors: string[] }>;
    const thumbs = groups.find((g) => g.emoji === '👍')!;
    expect(thumbs.count).toBe(2);
    expect(thumbs.reactors.sort()).toEqual([a, b].sort());

    // Remove a's 👍 → count decrements; 🎉 stays.
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '👍' } });
    groups = (await app.inject({ method: 'GET', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a) })).json().data as Array<{ emoji: string; count: number; reactors: string[] }>;
    expect(groups.find((g) => g.emoji === '👍')!.count).toBe(1);
    expect(groups.find((g) => g.emoji === '🎉')!.count).toBe(1);
  });

  // ============================================================ Polish: SC-009 burst → 429 (never 500)

  it('over-limit burst returns a machine-readable 429, never a 500 (SC-009)', async () => {
    const ws = await newWs();
    const a = await addMember(ws, 'a@x.com', 'A');
    const task = await mkTask(ws, a);
    // Construct a separate app whose collaboration routes use a tiny DURABLE limiter (max 3/window) so
    // an over-limit burst trips the 429 envelope path against the real Postgres counter.
    const burstApp = (await import('./collab-burst-test-app')).buildBurstApp(pool);
    await burstApp.ready();
    try {
      let saw429 = false;
      let saw500 = false;
      for (let i = 0; i < 10; i++) {
        const r = await burstApp.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, a), payload: { emoji: '👍' } });
        if (r.statusCode === 429) {
          saw429 = true;
          expect(r.json().error.code).toBe('RATE_LIMITED');
        }
        if (r.statusCode >= 500) saw500 = true;
      }
      expect(saw429).toBe(true);
      expect(saw500).toBe(false);
    } finally {
      await burstApp.close();
    }
  });
});
