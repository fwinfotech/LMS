import { describe, expect, it } from 'vitest';

import { mapPosts, mapRating, mapReviews, mapThreads } from './social';

const garbage: unknown[] = [
  null,
  undefined,
  0,
  'x',
  true,
  [],
  {},
  { data: null },
  { data: 'no' },
  { data: { items: 'bad' } },
];

/** ENVELOPE-SAFE: social mappers never throw on a malformed body. */
describe('social mappers ENVELOPE-SAFE invariant', () => {
  it('never throws and returns valid shapes', () => {
    for (const g of garbage) {
      const rating = mapRating(g);
      expect(typeof rating.count).toBe('number');
      expect(Array.isArray(mapReviews(g))).toBe(true);
      expect(Array.isArray(mapThreads(g))).toBe(true);
      expect(Array.isArray(mapPosts(g))).toBe(true);
    }
  });
});
