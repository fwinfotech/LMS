import { describe, expect, it } from 'vitest';

import { computeAggregate } from './rating-aggregate';

describe('computeAggregate (INV-5)', () => {
  it('counts and distributes across 1..5', () => {
    const agg = computeAggregate({ byStar: { 5: 3, 4: 1, 2: 1 } }, 1);
    expect(agg.count).toBe(5);
    expect(agg.distribution).toEqual({ 1: 0, 2: 1, 3: 0, 4: 1, 5: 3 });
  });

  it('rounds the average to one decimal', () => {
    // (5+5+5+4) / 4 = 4.75 -> 4.8
    const agg = computeAggregate({ byStar: { 5: 3, 4: 1 } }, 1);
    expect(agg.average).toBe(4.8);
  });

  it('suppresses the average to null below the org minimum (neutral, not zero)', () => {
    const agg = computeAggregate({ byStar: { 5: 4 } }, 5);
    expect(agg.average).toBeNull();
    expect(agg.count).toBe(4);
    expect(agg.distribution[5]).toBe(4);
  });

  it('reveals the average once the count meets the minimum', () => {
    const agg = computeAggregate({ byStar: { 5: 5 } }, 5);
    expect(agg.average).toBe(5);
    expect(agg.count).toBe(5);
  });

  it('returns null average for an unrated course (count 0)', () => {
    const agg = computeAggregate({ byStar: {} }, 5);
    expect(agg.average).toBeNull();
    expect(agg.count).toBe(0);
    expect(agg.distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  });
});
