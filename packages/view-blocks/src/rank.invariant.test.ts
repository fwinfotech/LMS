import { describe, expect, it } from 'vitest';

import { rankAfter, rankBefore, reorderRank } from './rank';

/**
 * INVARIANT RANK-MONOTONIC: reorderRank(prev, next) ALWAYS returns a value strictly between its
 * neighbors and never collides — for boundary (head/tail/empty) and dense (repeated midpoint) cases.
 * This guarantees a drop is a single-attribute write that never renumbers siblings and never produces
 * two equal ranks.
 */
describe('INVARIANT RANK-MONOTONIC', () => {
  it('empty list → a single anchor rank', () => {
    const r = reorderRank(null, null);
    expect(r.length).toBeGreaterThan(0);
  });

  it('head insert sorts strictly before the first item', () => {
    const first = reorderRank(null, null);
    const head = rankBefore(first);
    expect(head < first).toBe(true);
  });

  it('tail insert sorts strictly after the last item', () => {
    const last = reorderRank(null, null);
    const tail = rankAfter(last);
    expect(tail > last).toBe(true);
  });

  it('midpoint is strictly between two neighbors', () => {
    const a = reorderRank(null, null); // 'U'
    const b = rankAfter(a);
    const mid = reorderRank(a, b);
    expect(a < mid).toBe(true);
    expect(mid < b).toBe(true);
  });

  it('dense repeated inserts between the same two anchors never collide and stay ordered', () => {
    let lo = reorderRank(null, null);
    const hi = rankAfter(lo);
    const seen = new Set<string>([lo, hi]);
    let prev = lo;
    for (let i = 0; i < 200; i++) {
      const mid = reorderRank(prev, hi);
      expect(prev < mid, `iter ${i}: ${prev} < ${mid}`).toBe(true);
      expect(mid < hi, `iter ${i}: ${mid} < ${hi}`).toBe(true);
      expect(seen.has(mid), `iter ${i}: collision ${mid}`).toBe(false);
      seen.add(mid);
      prev = mid;
      lo = mid;
    }
  });

  it('repeated head inserts stay strictly decreasing', () => {
    let head = reorderRank(null, null);
    let prev = head;
    for (let i = 0; i < 100; i++) {
      head = rankBefore(prev);
      expect(head < prev, `iter ${i}: ${head} < ${prev}`).toBe(true);
      prev = head;
    }
  });

  it('a full sequence of random-position inserts remains globally sorted with unique ranks', () => {
    const list: string[] = [reorderRank(null, null)];
    let seed = 42;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 300; i++) {
      const pos = Math.floor(rand() * (list.length + 1));
      const prev = pos > 0 ? list[pos - 1]! : null;
      const next = pos < list.length ? list[pos]! : null;
      const r = reorderRank(prev, next);
      list.splice(pos, 0, r);
    }
    const sorted = [...list].sort();
    expect(list).toEqual(sorted);
    expect(new Set(list).size).toBe(list.length);
  });

  it('throws when neighbors are out of order', () => {
    expect(() => reorderRank('Z', 'A')).toThrow();
  });
});
