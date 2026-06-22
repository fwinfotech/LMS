import type { Candidate, ConflictCard, Resolution } from '@repo/conflicts';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgConflictStore } from './pg-conflict-store';

describe.skipIf(!hasTestDb)('PgConflictStore (integration)', () => {
  let pool: Pool;
  let store: PgConflictStore;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgConflictStore(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;

  const cand = (value: string, author: string): Candidate<string> => ({
    value,
    author,
    device: 'd',
    at: '2026-06-15T00:00:00.000Z',
    clientId: author,
  });

  const mkCard = (ws: string, node: string, over: Partial<ConflictCard<string>> = {}): ConflictCard<string> => ({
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

  const resolution = (value: string): Resolution<string> => ({
    value,
    resolvedBy: 'alice',
    choice: 'theirs',
    at: new Date().toISOString(),
  });

  it('durability: a card written by one store instance is read by a FRESH store/connection (SC-002)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await store.upsertOpen(mkCard(ws, node));

    // A brand-new pool + store, as if the server had restarted.
    const pool2 = createTestPool();
    try {
      const store2 = new PgConflictStore(pool2);
      const persisted = await store2.getInWorkspace(ws, card.id);
      expect(persisted?.id).toBe(card.id);
      expect(persisted?.candidates.map((c) => c.value)).toEqual(['done', 'blocked']);
      expect(persisted?.status).toBe('open');
    } finally {
      await pool2.end();
    }
  });

  it('partial-unique dedup under CONCURRENT upsertOpen ⇒ exactly one open card (INV-CONFLICT-DEDUP)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    await Promise.all([
      store.upsertOpen(mkCard(ws, node)),
      store.upsertOpen(mkCard(ws, node)),
      store.upsertOpen(mkCard(ws, node)),
    ]);
    const open = await store.listByWorkspace(ws, 'open');
    expect(open).toHaveLength(1);
  });

  it('upsertOpen merges a genuinely-new candidate into the single open card', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    await store.upsertOpen(mkCard(ws, node));
    const merged = await store.upsertOpen(
      mkCard(ws, node, { candidates: [cand('done', 'alice'), cand('in_review', 'carol')] }),
    );
    expect(merged.candidates.map((c) => c.value)).toEqual(['done', 'blocked', 'in_review']);
    expect(await store.listByWorkspace(ws, 'open')).toHaveLength(1);
  });

  it('conditional resolve race: two near-simultaneous resolves ⇒ exactly one winner (INV-RESOLVE-ONCE)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await store.upsertOpen(mkCard(ws, node));

    const [a, b] = await Promise.all([
      store.resolveIfOpen(ws, card.id, resolution('blocked')),
      store.resolveIfOpen(ws, card.id, resolution('done')),
    ]);
    const winners = [a, b].filter((x) => x !== null);
    expect(winners).toHaveLength(1); // exactly one UPDATE matched status='open'
    expect((await store.getInWorkspace(ws, card.id))?.status).toBe('resolved');
  });

  it('workspace scoping: a foreign workspace can neither read nor resolve the card (SC-005)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const node = await newNode(wsA);
    const card = await store.upsertOpen(mkCard(wsA, node));

    expect(await store.getInWorkspace(wsB, card.id)).toBeUndefined();
    expect(await store.resolveIfOpen(wsB, card.id, resolution('blocked'))).toBeNull();
    expect(await store.listByWorkspace(wsB, 'all')).toHaveLength(0);
    // Still open and untouched in its own workspace.
    expect((await store.getInWorkspace(wsA, card.id))?.status).toBe('open');
  });

  it('listByWorkspace filters open / resolved / all', async () => {
    const ws = await newWs();
    const n1 = await newNode(ws);
    const n2 = await newNode(ws);
    await store.upsertOpen(mkCard(ws, n1));
    const c2 = await store.upsertOpen(mkCard(ws, n2));
    await store.resolveIfOpen(ws, c2.id, resolution('blocked'));

    expect(await store.listByWorkspace(ws, 'open')).toHaveLength(1);
    expect(await store.listByWorkspace(ws, 'resolved')).toHaveLength(1);
    expect(await store.listByWorkspace(ws, 'all')).toHaveLength(2);
  });
});
