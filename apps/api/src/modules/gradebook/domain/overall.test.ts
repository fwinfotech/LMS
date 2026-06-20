import { describe, expect, it } from 'vitest';

import { overall } from './overall';

describe('overall (046 OverallGrade VO, FR-014)', () => {
  it('empty graded set → 0/0/0', () => {
    expect(overall([], false)).toEqual({ earned: 0, outOf: 0, percentage: 0, provisional: false });
  });

  it('sums earned and outOf across graded pairs', () => {
    const r = overall(
      [
        { score: 8, max: 10 },
        { score: 5, max: 10 },
      ],
      false,
    );
    expect(r.earned).toBe(13);
    expect(r.outOf).toBe(20);
    expect(r.percentage).toBe(65);
  });

  it('guards division when outOf is 0 (all-zero-max assessments)', () => {
    expect(overall([{ score: 0, max: 0 }], false)).toMatchObject({
      earned: 0,
      outOf: 0,
      percentage: 0,
    });
  });

  it('rounds the percentage to the nearest integer', () => {
    // 1/3 = 33.33% → 33
    expect(overall([{ score: 1, max: 3 }], false).percentage).toBe(33);
    // 2/3 = 66.66% → 67
    expect(overall([{ score: 2, max: 3 }], false).percentage).toBe(67);
  });

  it('passes provisional through unchanged', () => {
    expect(overall([{ score: 5, max: 5 }], true).provisional).toBe(true);
    expect(overall([{ score: 5, max: 5 }], false).provisional).toBe(false);
  });
});
