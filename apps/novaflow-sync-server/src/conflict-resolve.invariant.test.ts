import type { Candidate, ConflictCard } from '@repo/conflicts';
import { PgConflictStore } from '@repo/conflicts-pg';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-RESOLVE-ONCE (052): every resolve produces EXACTLY ONE `conflict.resolved` audit entry. A
 * re-resolve adds zero rows and returns the existing resolution; two near-simultaneous resolves of one
 * open card yield exactly one winner and exactly one audit row (conditional UPDATE ... WHERE
 * status='open'). A merge value outside the candidate set is recorded verbatim and audited.
 */
describe.skipIf(!hasTestDb)('INV-RESOLVE-ONCE: one audit entry per resolve (end-to-end)', () => {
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
  const h = (ws: string, account = uuidv7()) => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': 'member',
  });
  const cand = (value: string, author: string): Candidate<string> => ({
    value,
    author,
    device: 'd',
    at: 't',
    clientId: author,
  });
  const seed = (ws: string, node: string) =>
    store.upsertOpen({
      id: uuidv7(),
      workspaceId: ws,
      nodeId: node,
      field: 'status',
      candidates: [cand('done', 'alice'), cand('blocked', 'bob')],
      owner: 'alice',
      status: 'open',
      createdAt: new Date().toISOString(),
    });
  const auditCount = async (ws: string) =>
    Number(
      (
        await pool.query<{ n: string }>(
          `SELECT count(*) AS n FROM audit_log WHERE workspace_id=$1 AND action='conflict.resolved'`,
          [ws],
        )
      ).rows[0]!.n,
    );

  it('exactly one audit entry per resolve; a re-resolve adds zero and returns the existing resolution (FR-005/SC-004)', async () => {
    const ws = await newWs();
    const card = await seed(ws, await newNode(ws));

    const first = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(ws, 'resolver-1'),
      payload: { choice: 'theirs' },
    });
    expect(first.statusCode).toBe(200);
    expect((first.json().data as ConflictCard).resolution?.resolvedBy).toBe('resolver-1');
    expect(await auditCount(ws)).toBe(1);

    // Re-resolve (even with a different choice / resolver): idempotent. Zero new audit rows; the first
    // resolution is preserved.
    const again = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(ws, 'resolver-2'),
      payload: { choice: 'mine' },
    });
    expect(again.statusCode).toBe(200);
    const card2 = again.json().data as ConflictCard;
    expect(card2.status).toBe('resolved');
    expect(card2.resolution?.resolvedBy).toBe('resolver-1'); // original resolver wins
    expect(await auditCount(ws)).toBe(1);
  });

  it('two near-simultaneous resolves ⇒ exactly one winner, exactly one audit row (edge case)', async () => {
    const ws = await newWs();
    const card = await seed(ws, await newNode(ws));

    const [a, b] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/v1/conflicts/${card.id}/resolve`,
        headers: h(ws, 'racer-A'),
        payload: { choice: 'theirs' },
      }),
      app.inject({
        method: 'POST',
        url: `/v1/conflicts/${card.id}/resolve`,
        headers: h(ws, 'racer-B'),
        payload: { choice: 'mine' },
      }),
    ]);
    // Both observe a resolved state (idempotent), but only ONE audit row exists.
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(await auditCount(ws)).toBe(1);
    expect((await store.getInWorkspace(ws, card.id))?.status).toBe('resolved');
  });

  it('a merge value outside the candidate set is recorded verbatim and audited (edge case)', async () => {
    const ws = await newWs();
    const card = await seed(ws, await newNode(ws));
    const res = await app.inject({
      method: 'POST',
      url: `/v1/conflicts/${card.id}/resolve`,
      headers: h(ws),
      payload: { choice: 'merge', value: { custom: 'new-state' } },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json().data as ConflictCard).resolution?.value).toEqual({ custom: 'new-state' });

    const payload = (
      await pool.query<{ payload: { value: unknown } }>(
        `SELECT payload FROM audit_log WHERE workspace_id=$1 AND action='conflict.resolved'`,
        [ws],
      )
    ).rows[0]!.payload;
    expect(payload.value).toEqual({ custom: 'new-state' });
    expect(await auditCount(ws)).toBe(1);
  });
});
