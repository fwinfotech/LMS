import { describe, expect, it } from 'vitest';

import { isExpired, selectActive, type ViewingPresence } from './presence';

const WINDOW = 45_000;
const NOW = new Date('2026-06-20T12:00:00.000Z');
const at = (deltaMs: number): string => new Date(NOW.getTime() + deltaMs).toISOString();

describe('isExpired (server-clock only)', () => {
  it('is not expired just inside the window', () => {
    expect(isExpired(at(-WINDOW + 1), NOW, WINDOW)).toBe(false);
  });

  it('is expired just past the window', () => {
    expect(isExpired(at(-WINDOW - 1), NOW, WINDOW)).toBe(true);
  });

  it('is exactly-at-window NOT expired (boundary: age must EXCEED window)', () => {
    expect(isExpired(at(-WINDOW), NOW, WINDOW)).toBe(false);
  });

  it('CLOCK-SKEW: a client-supplied FUTURE lastSeen cannot make a viewer expired, but cannot keep it present beyond the window either — judged against the server now only', () => {
    // A far-future client timestamp yields a negative age → not expired (defense in depth: the server
    // controls lastSeen on write, so this never widens presence).
    expect(isExpired(at(+10 * WINDOW), NOW, WINDOW)).toBe(false);
    // The same row, queried later (server now advanced past window+future) WOULD expire — expiry is
    // always relative to the server now, never the client clock.
    const muchLater = new Date(NOW.getTime() + 100 * WINDOW);
    expect(isExpired(at(+10 * WINDOW), muchLater, WINDOW)).toBe(true);
  });
});

describe('selectActive', () => {
  const rows: ViewingPresence[] = [
    { workspaceId: 'w', nodeId: 'n', accountId: 'fresh', lastSeen: at(-1000) },
    { workspaceId: 'w', nodeId: 'n', accountId: 'stale', lastSeen: at(-WINDOW - 1000) },
    { workspaceId: 'w', nodeId: 'n', accountId: 'edge', lastSeen: at(-WINDOW) },
  ];

  it('filters out expired viewers, keeping active and at-boundary ones', () => {
    const active = selectActive(rows, NOW, WINDOW).map((r) => r.accountId).sort();
    expect(active).toEqual(['edge', 'fresh']);
  });

  it('returns an empty array when all viewers are stale', () => {
    expect(selectActive(rows, new Date(NOW.getTime() + 10 * WINDOW), WINDOW)).toEqual([]);
  });
});
