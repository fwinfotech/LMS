import { describe, expect, it } from 'vitest';

import type { OrgReviewSettingsPort, RatingReadPort } from '../domain/ports';
import { RatingProjectionAdapter, RatingSignalAdapter } from './rating-projection.adapter';

const settings = (min: number): OrgReviewSettingsPort => ({
  requiresCompletion: async () => false,
  minForAverage: async () => min,
});

const reads = (byStar: Partial<Record<1 | 2 | 3 | 4 | 5, number>>): RatingReadPort => ({
  tally: async () => ({ byStar }),
});

describe('rating projection + signal ports (FR-005/FR-006)', () => {
  it('projection exposes { average, count, distribution }', async () => {
    const proj = new RatingProjectionAdapter(reads({ 5: 5 }), settings(5));
    const agg = await proj.forCourse('t', 'c');
    expect(agg.count).toBe(5);
    expect(agg.average).toBe(5);
    expect(agg.distribution[5]).toBe(5);
  });

  it('signal is neutral (null average), not zero, below the org minimum (SC-006)', async () => {
    const proj = new RatingProjectionAdapter(reads({ 5: 3 }), settings(5));
    const signal = new RatingSignalAdapter(proj);
    const s = await signal.forCourse('t', 'c');
    expect(s.count).toBe(3);
    expect(s.average).toBeNull();
  });

  it('signal is neutral (null) for an unrated course', async () => {
    const proj = new RatingProjectionAdapter(reads({}), settings(5));
    const signal = new RatingSignalAdapter(proj);
    const s = await signal.forCourse('t', 'c');
    expect(s.count).toBe(0);
    expect(s.average).toBeNull();
  });
});
