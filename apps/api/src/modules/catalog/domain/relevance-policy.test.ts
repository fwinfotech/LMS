import { describe, expect, it } from 'vitest';

import {
  blendedScore,
  boundedRatingBoost,
  DEFAULT_RATING_BOOST_CAP,
  type RankCandidate,
  rankComparator,
} from './relevance-policy';

describe('047 RelevancePolicy — bounded rating boost (FR-007/008, Clarification 2)', () => {
  it('boost never exceeds the cap and is monotonic in rating', () => {
    const cap = 0.12;
    expect(boundedRatingBoost(5, 100, cap)).toBeCloseTo(cap, 6); // a perfect rating = the full cap
    expect(boundedRatingBoost(5, 100, cap)).toBeLessThanOrEqual(cap);
    expect(boundedRatingBoost(2.5, 10, cap)).toBeCloseTo(cap * 0.5, 6);
    expect(boundedRatingBoost(4, 1, cap)).toBeLessThan(boundedRatingBoost(5, 1, cap));
  });

  it('unrated or below-minimum course gets zero boost (no penalty, FR-008)', () => {
    expect(boundedRatingBoost(null, 0)).toBe(0);
    expect(boundedRatingBoost(null, 5)).toBe(0);
    expect(boundedRatingBoost(4.5, 0)).toBe(0); // count 0 → treated as unrated
  });

  it('a single rating yields the same boost as many — volume cannot game ranking', () => {
    expect(boundedRatingBoost(5, 1)).toBe(boundedRatingBoost(5, 1000));
  });

  it('INV-4: a low-rated exact match always outranks a high-rated weak match', () => {
    // Exact-title match → high textual relevance; weak match → materially lower relevance.
    const cmp = rankComparator();
    const exactLowRated: RankCandidate = {
      courseId: 'a',
      relevance: 1.0,
      ratingAvg: 1.0,
      ratingCount: 50,
      publishedAt: 1,
    };
    const weakHighRated: RankCandidate = {
      courseId: 'b',
      relevance: 0.5,
      ratingAvg: 5.0,
      ratingCount: 500,
      publishedAt: 2,
    };
    // blended(exact) = 1.0 * (1 + ~0.024) ≈ 1.024; blended(weak) = 0.5 * 1.12 = 0.56 → exact wins.
    expect(cmp(exactLowRated, weakHighRated)).toBeLessThan(0); // exact sorts first
    expect(blendedScore(1.0, 1.0, 50)).toBeGreaterThan(blendedScore(0.5, 5.0, 500));
  });

  it('among comparable textual matches, the better-rated course wins (SC-003)', () => {
    const cmp = rankComparator();
    const a: RankCandidate = {
      courseId: 'a',
      relevance: 1.0,
      ratingAvg: 4.8,
      ratingCount: 20,
      publishedAt: 1,
    };
    const b: RankCandidate = {
      courseId: 'b',
      relevance: 1.0,
      ratingAvg: 3.0,
      ratingCount: 20,
      publishedAt: 1,
    };
    expect(cmp(a, b)).toBeLessThan(0); // higher rating sorts first
  });

  it('INV-6: tie-break ordering is deterministic and total (stable paging)', () => {
    const cmp = rankComparator();
    // Equal relevance + equal rating → recency, then courseId.
    const older: RankCandidate = {
      courseId: 'z',
      relevance: 1,
      ratingAvg: null,
      ratingCount: 0,
      publishedAt: 10,
    };
    const newer: RankCandidate = {
      courseId: 'a',
      relevance: 1,
      ratingAvg: null,
      ratingCount: 0,
      publishedAt: 20,
    };
    expect(cmp(older, newer)).toBeGreaterThan(0); // newer first

    const sameTime1: RankCandidate = {
      courseId: 'b',
      relevance: 1,
      ratingAvg: null,
      ratingCount: 0,
      publishedAt: 5,
    };
    const sameTime2: RankCandidate = {
      courseId: 'a',
      relevance: 1,
      ratingAvg: null,
      ratingCount: 0,
      publishedAt: 5,
    };
    expect(cmp(sameTime1, sameTime2)).toBeGreaterThan(0); // courseId 'a' before 'b'
    // total order: sorting twice yields identical order.
    const xs = [older, newer, sameTime1, sameTime2];
    const s1 = [...xs].sort(cmp).map((c) => c.courseId);
    const s2 = [...xs].sort(cmp).map((c) => c.courseId);
    expect(s1).toEqual(s2);
  });

  it('exposes a default cap consistent with the configured ~12%', () => {
    expect(DEFAULT_RATING_BOOST_CAP).toBeCloseTo(0.12, 6);
  });
});
