import { describe, expect, it } from 'vitest';

import {
  cycleTimeStats,
  percentile,
  throughputAverage,
} from './forecast';

describe('percentile', () => {
  it('returns sane nearest-rank values', () => {
    const sorted = [1, 2, 3, 4] as const;
    // rank = ceil(0.5 * 4) = 2 -> index 1 -> 2
    expect(percentile(sorted, 0.5)).toBe(2);
    // rank = ceil(0.85 * 4) = 4 -> index 3 -> 4
    expect(percentile(sorted, 0.85)).toBe(4);
  });

  it('clamps the extremes', () => {
    const sorted = [10, 20, 30] as const;
    expect(percentile(sorted, 0)).toBe(10);
    expect(percentile(sorted, 1)).toBe(30);
  });

  it('throws on an empty array', () => {
    expect(() => percentile([], 0.5)).toThrow(RangeError);
  });
});

describe('cycleTimeStats', () => {
  it('returns the expected count and ordered percentiles', () => {
    const stats = cycleTimeStats([5, 1, 3, 2, 4, 6, 8, 7, 10, 9]);
    expect(stats.count).toBe(10);
    expect(stats.p50).toBeLessThanOrEqual(stats.p85);
    expect(stats.p85).toBeLessThanOrEqual(stats.p95);
  });
});

describe('throughputAverage', () => {
  it('computes the mean', () => {
    expect(throughputAverage([2, 4])).toBe(3);
  });

  it('returns 0 for an empty array', () => {
    expect(throughputAverage([])).toBe(0);
  });
});
