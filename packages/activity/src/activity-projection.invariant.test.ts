import { describe, expect, it } from 'vitest';

import { mergeActivity } from './activity-projection';
import type { AuditInputRecord, CrdtOpInputRecord } from './types';

/**
 * INV-3 (projection slice): the merged feed is reverse-chronological, tenant-safe (no cross-workspace
 * input leaks through the projection), and a missing-version document item degrades to a deep-link the
 * UI can resolve to a history view rather than throwing.
 */
const audit = (over: Partial<AuditInputRecord>): AuditInputRecord => ({
  seq: 1,
  workspaceId: 'ws-A',
  actorId: 'alice',
  action: 'node.created',
  target: 'n1',
  payload: {},
  created: '2026-06-20T00:00:01.000Z',
  ...over,
});
const op = (over: Partial<CrdtOpInputRecord>): CrdtOpInputRecord => ({
  serverSeq: 1,
  docId: 'doc-1',
  clientId: 'bob',
  created: '2026-06-20T00:00:02.000Z',
  ...over,
});

describe('mergeActivity invariants (042 INV-3)', () => {
  it('merges audit + CRDT inputs into one reverse-chronological stream', () => {
    const items = mergeActivity(
      [
        audit({ seq: 1, created: '2026-06-20T00:00:01.000Z' }),
        audit({ seq: 2, created: '2026-06-20T00:00:03.000Z', target: 'n2' }),
      ],
      [op({ serverSeq: 5, created: '2026-06-20T00:00:02.000Z' })],
    );
    expect(items.map((i) => i.created)).toEqual([
      '2026-06-20T00:00:03.000Z',
      '2026-06-20T00:00:02.000Z',
      '2026-06-20T00:00:01.000Z',
    ]);
  });

  it('orders ties deterministically by seq descending', () => {
    const t = '2026-06-20T00:00:05.000Z';
    const items = mergeActivity([audit({ seq: 10, created: t }), audit({ seq: 11, created: t, target: 'n2' })], []);
    expect(items.map((i) => i.seq)).toEqual([11, 10]);
  });

  it('is tenant-safe: a foreign-workspace audit record never leaks through when a workspaceId is given', () => {
    const items = mergeActivity(
      [audit({ seq: 1, workspaceId: 'ws-A' }), audit({ seq: 2, workspaceId: 'ws-B', target: 'leak' })],
      [],
      { workspaceId: 'ws-A' },
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.target).toBe('n1');
    expect(items.some((i) => i.target === 'leak')).toBe(false);
  });

  it('a missing-version document item degrades to a resolvable deep-link rather than throwing', () => {
    const items = mergeActivity(
      [audit({ seq: 1, action: 'doc.restored', target: 'doc-1', payload: { docId: 'doc-1' } })],
      [],
    );
    expect(items[0]!.kind).toBe('doc');
    expect(items[0]!.deepLink?.docId).toBe('doc-1');
    expect(Number.isNaN(items[0]!.deepLink?.version)).toBe(true);
  });
});
