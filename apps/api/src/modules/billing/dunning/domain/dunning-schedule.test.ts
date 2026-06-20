import { describe, expect, it } from 'vitest';

import { dunningSchedule, nextRetryAt } from './dunning-schedule';

const FIRST = new Date('2026-06-01T00:00:00.000Z');
const day = (n: number): Date => new Date(FIRST.getTime() + n * 24 * 60 * 60 * 1000);
const DEFAULTS = { retryDaysOffsets: [1, 3, 5], graceDays: 7 };

describe('dunningSchedule (042 — FR-006)', () => {
  it('derives day-1/3/5 retries and a day-7 cancel from the shipped defaults', () => {
    const s = dunningSchedule(DEFAULTS, FIRST);
    expect(s.retryAts.map((d) => d.toISOString())).toEqual([
      day(1).toISOString(),
      day(3).toISOString(),
      day(5).toISOString(),
    ]);
    expect(s.graceEndsAt.toISOString()).toBe(day(7).toISOString());
  });

  it('recomputes correctly under non-default offsets/grace', () => {
    const s = dunningSchedule({ retryDaysOffsets: [2, 4], graceDays: 5 }, FIRST);
    expect(s.retryAts.map((d) => d.toISOString())).toEqual([
      day(2).toISOString(),
      day(4).toISOString(),
    ]);
    expect(s.graceEndsAt.toISOString()).toBe(day(5).toISOString());
  });

  it('drops offsets at or beyond the grace window and sorts ascending', () => {
    const s = dunningSchedule({ retryDaysOffsets: [5, 1, 7, 9, 3], graceDays: 7 }, FIRST);
    expect(s.retryAts.map((d) => d.toISOString())).toEqual([
      day(1).toISOString(),
      day(3).toISOString(),
      day(5).toISOString(),
    ]);
  });

  it('nextRetryAt returns the n-th retry then null once exhausted', () => {
    expect(nextRetryAt(DEFAULTS, FIRST, 0)?.toISOString()).toBe(day(1).toISOString());
    expect(nextRetryAt(DEFAULTS, FIRST, 1)?.toISOString()).toBe(day(3).toISOString());
    expect(nextRetryAt(DEFAULTS, FIRST, 2)?.toISOString()).toBe(day(5).toISOString());
    expect(nextRetryAt(DEFAULTS, FIRST, 3)).toBeNull(); // schedule exhausted → terminal cancel applies
  });
});
