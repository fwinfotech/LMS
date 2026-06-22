import { beforeEach, describe, expect, it } from 'vitest';

import type { Candidate, ConflictCard, Resolution } from './conflict';
import type { ConflictStore } from './conflict-store';
import { InMemoryConflictStore } from './in-memory-conflict-store';

const cand = (value: string, author: string): Candidate<string> => ({
  value,
  author,
  device: 'd',
  at: '2026-06-15T00:00:00.000Z',
  clientId: author,
});

const mkCard = (
  id: string,
  over: Partial<ConflictCard<string>> = {},
): ConflictCard<string> => ({
  id,
  workspaceId: 'w1',
  nodeId: 'n1',
  field: 'status',
  candidates: [cand('done', 'alice'), cand('blocked', 'bob')],
  owner: 'alice',
  status: 'open',
  createdAt: '2026-06-15T00:00:00.000Z',
  ...over,
});

const resolution = (value: string): Resolution<string> => ({
  value,
  resolvedBy: 'alice',
  choice: 'theirs',
  at: '2026-06-15T01:00:00.000Z',
});

describe('InMemoryConflictStore (ConflictStore port)', () => {
  let store: ConflictStore;
  beforeEach(() => {
    store = new InMemoryConflictStore();
  });

  it('upsertOpen dedupes to one open card per (workspace, node, field) and merges new candidates (FR-006)', async () => {
    const first = await store.upsertOpen(mkCard('a'));
    expect(first.id).toBe('a');

    // A second upsert on the same key returns the SAME card and merges a genuinely-new candidate.
    const second = await store.upsertOpen(
      mkCard('b', { candidates: [cand('done', 'alice'), cand('in_review', 'carol')] }),
    );
    expect(second.id).toBe('a'); // not a duplicate
    expect(second.candidates.map((c) => c.value)).toEqual(['done', 'blocked', 'in_review']);

    expect(await store.listByWorkspace('w1', 'open')).toHaveLength(1);
  });

  it('upsertOpen keys separately per workspace, node, and field', async () => {
    await store.upsertOpen(mkCard('a'));
    await store.upsertOpen(mkCard('b', { workspaceId: 'w2' }));
    await store.upsertOpen(mkCard('c', { nodeId: 'n2' }));
    await store.upsertOpen(mkCard('d', { field: 'title' }));
    expect(await store.listByWorkspace('w1', 'all')).toHaveLength(3); // a, c, d
    expect(await store.listByWorkspace('w2', 'all')).toHaveLength(1); // b
  });

  it('listByWorkspace filters open / resolved / all', async () => {
    await store.upsertOpen(mkCard('a'));
    await store.upsertOpen(mkCard('b', { nodeId: 'n2' }));
    await store.resolveIfOpen('w1', 'b', resolution('blocked'));

    expect((await store.listByWorkspace('w1', 'open')).map((c) => c.id)).toEqual(['a']);
    expect((await store.listByWorkspace('w1', 'resolved')).map((c) => c.id)).toEqual(['b']);
    expect((await store.listByWorkspace('w1', 'all')).map((c) => c.id).sort()).toEqual(['a', 'b']);
  });

  it('getInWorkspace returns undefined for a foreign-workspace id (isolation)', async () => {
    await store.upsertOpen(mkCard('a'));
    expect(await store.getInWorkspace('w1', 'a')).toBeDefined();
    expect(await store.getInWorkspace('w2', 'a')).toBeUndefined();
  });

  it('resolveIfOpen flips only when open and is a no-op when already resolved (FR-005)', async () => {
    await store.upsertOpen(mkCard('a'));
    const resolved = await store.resolveIfOpen('w1', 'a', resolution('blocked'));
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.resolution?.value).toBe('blocked');

    // Second resolve is a no-op (the conditional flip already happened) → null.
    const again = await store.resolveIfOpen('w1', 'a', resolution('done'));
    expect(again).toBeNull();
    // The first resolution is preserved.
    expect((await store.getInWorkspace('w1', 'a'))?.resolution?.value).toBe('blocked');
  });

  it('resolveIfOpen returns null for an unknown or cross-workspace card', async () => {
    await store.upsertOpen(mkCard('a'));
    expect(await store.resolveIfOpen('w1', 'missing', resolution('x'))).toBeNull();
    expect(await store.resolveIfOpen('w2', 'a', resolution('x'))).toBeNull();
  });
});
