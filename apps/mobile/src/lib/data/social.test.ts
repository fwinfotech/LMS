import { describe, expect, it } from 'vitest';

import { mapPosts, mapRating, mapReviews, mapThreads } from './social';

describe('mapRating', () => {
  it('maps average + count, average nullable', () => {
    expect(mapRating({ data: { average: 4.2, count: 10 } })).toEqual({ average: 4.2, count: 10 });
    expect(mapRating({ data: { average: null, count: 0 } })).toEqual({ average: null, count: 0 });
  });
});

describe('mapReviews', () => {
  it('reads items or a bare array, dropping rows without an id', () => {
    expect(
      mapReviews({ data: { items: [{ id: 'r1', stars: 5, comment: 'great', createdAt: 'x' }] } }),
    ).toEqual([{ id: 'r1', stars: 5, comment: 'great', createdAt: 'x' }]);
    expect(mapReviews([{ id: 'r2', stars: 3 }])).toHaveLength(1);
    expect(mapReviews({ data: { items: [{ stars: 1 }] } })).toHaveLength(0);
  });
});

describe('mapThreads', () => {
  it('maps threads from items/threads/bare array', () => {
    expect(
      mapThreads({ data: { items: [{ id: 't1', title: 'Q', kind: 'question' }] } }),
    ).toHaveLength(1);
  });
});

describe('mapPosts', () => {
  it('flattens the nested post tree with depth (preorder)', () => {
    const body = {
      data: {
        posts: [
          {
            id: 'p1',
            body: 'root',
            authorId: 'a',
            createdAt: 'x',
            replies: [{ id: 'p2', body: 'child', authorId: 'b', createdAt: 'y', replies: [] }],
          },
        ],
      },
    };
    const flat = mapPosts(body);
    expect(flat.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(flat[1]?.depth).toBe(1);
  });
});
