import { describe, expect, it } from 'vitest';

import { combineDigest, type DigestItem } from './digest';

const item = (id: string, at: string): DigestItem => ({
  notificationId: id,
  summary: `update ${id}`,
  sourceId: `task-${id}`,
  actorId: 'bob',
  at,
});

describe('combineDigest (T012, FR-017)', () => {
  it('combines a recipient batch into ONE payload (not one per item)', () => {
    const out = combineDigest('alice', 'W1', [
      item('a', '2026-06-21T08:00:00Z'),
      item('b', '2026-06-21T09:00:00Z'),
    ]);
    expect(out).not.toBeNull();
    expect(out!.count).toBe(2);
    expect(out!.items).toHaveLength(2);
    expect(out!.title).toBe('2 updates');
  });

  it('emits NOTHING for zero items (no empty digest is sent — edge case)', () => {
    expect(combineDigest('alice', 'W1', [])).toBeNull();
  });

  it('orders items chronologically (oldest first) and dedups by notificationId (retry-safe)', () => {
    const out = combineDigest('alice', 'W1', [
      item('b', '2026-06-21T09:00:00Z'),
      item('a', '2026-06-21T08:00:00Z'),
      item('a', '2026-06-21T08:00:00Z'),
    ]);
    expect(out!.items.map((i) => i.notificationId)).toEqual(['a', 'b']);
    expect(out!.count).toBe(2);
  });

  it('titles a single-item digest "1 update"', () => {
    const out = combineDigest('alice', 'W1', [item('a', '2026-06-21T08:00:00Z')]);
    expect(out!.title).toBe('1 update');
  });
});
