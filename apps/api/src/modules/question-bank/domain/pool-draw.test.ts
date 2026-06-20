import { describe, expect, it } from 'vitest';

import { PoolShortfallError } from './errors';
import { assertSufficient, nextVersionNumber, selectSeeded } from './pool-draw';

describe('044 pool-draw domain', () => {
  it('assertSufficient throws PoolShortfallError when eligible < drawCount', () => {
    expect(() => assertSufficient(5, 3)).toThrow(PoolShortfallError);
    try {
      assertSufficient(5, 3);
    } catch (e) {
      expect(e).toBeInstanceOf(PoolShortfallError);
      expect((e as PoolShortfallError).eligibleCount).toBe(3);
      expect((e as PoolShortfallError).drawCount).toBe(5);
    }
  });

  it('assertSufficient passes at exactly N and above', () => {
    expect(() => assertSufficient(5, 5)).not.toThrow();
    expect(() => assertSufficient(5, 10)).not.toThrow();
  });

  it('nextVersionNumber increments monotonically from 1', () => {
    expect(nextVersionNumber(null)).toBe(1);
    expect(nextVersionNumber(1)).toBe(2);
    expect(nextVersionNumber(7)).toBe(8);
  });

  it('selectSeeded is deterministic for a given seed and respects N (no Math.random)', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const r1 = selectSeeded(ids, 3, 42);
    const r2 = selectSeeded(ids, 3, 42);
    expect(r1).toEqual(r2);
    expect(r1).toHaveLength(3);
    // a different seed generally yields a different selection
    const r3 = selectSeeded(ids, 3, 99);
    expect(r3).toHaveLength(3);
    // every drawn id is from the source set
    expect(r1.every((x) => ids.includes(x))).toBe(true);
  });

  it('selectSeeded returns all ids when N >= length', () => {
    const ids = ['a', 'b'];
    expect(selectSeeded(ids, 5, 1)).toEqual(ids);
  });
});
