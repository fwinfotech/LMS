import { describe, expect, it } from 'vitest';

import { bucketOf, emptyDistribution, percentage } from './progress';

describe('percentage (046, mirrors 016)', () => {
  it('returns 0 when there are no countable lessons', () => {
    expect(percentage(0, 0)).toBe(0);
    expect(percentage(3, 0)).toBe(0);
  });

  it('rounds to the nearest integer and clamps to 100', () => {
    expect(percentage(1, 3)).toBe(33);
    expect(percentage(2, 3)).toBe(67);
    expect(percentage(5, 4)).toBe(100); // clamp
    expect(percentage(10, 10)).toBe(100);
  });
});

describe('bucketOf (046 cohort distribution, FR-004)', () => {
  it('maps every boundary to the expected bucket', () => {
    expect(bucketOf(0)).toBe('0');
    expect(bucketOf(1)).toBe('1-25');
    expect(bucketOf(25)).toBe('1-25');
    expect(bucketOf(26)).toBe('26-50');
    expect(bucketOf(50)).toBe('26-50');
    expect(bucketOf(51)).toBe('51-75');
    expect(bucketOf(75)).toBe('51-75');
    expect(bucketOf(76)).toBe('76-99');
    expect(bucketOf(99)).toBe('76-99');
    expect(bucketOf(100)).toBe('100');
  });
});

describe('emptyDistribution', () => {
  it('has every bucket present at zero', () => {
    expect(emptyDistribution()).toEqual({
      '0': 0,
      '1-25': 0,
      '26-50': 0,
      '51-75': 0,
      '76-99': 0,
      '100': 0,
    });
  });
});
