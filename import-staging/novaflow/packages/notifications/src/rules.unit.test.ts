import { describe, expect, it } from 'vitest';

import { isWithinQuietHours, nextOccurrenceOfHour } from './rules';

describe('isWithinQuietHours', () => {
  const q = { startHour: 22, endHour: 7 };

  it('23:00 UTC is inside the wrap-around window', () => {
    expect(isWithinQuietHours(new Date('2026-06-15T23:00:00Z'), q)).toBe(true);
  });

  it('12:00 UTC is outside the wrap-around window', () => {
    expect(isWithinQuietHours(new Date('2026-06-15T12:00:00Z'), q)).toBe(false);
  });

  it('07:00 UTC exactly is NOT inside (end exclusive)', () => {
    expect(isWithinQuietHours(new Date('2026-06-15T07:00:00Z'), q)).toBe(false);
  });
});

describe('nextOccurrenceOfHour', () => {
  it('06:00 -> hour 9 yields today at 09:00', () => {
    const result = nextOccurrenceOfHour(new Date('2026-06-15T06:00:00Z'), 9);
    expect(result.toISOString()).toBe('2026-06-15T09:00:00.000Z');
  });

  it('10:00 -> hour 9 yields tomorrow at 09:00', () => {
    const result = nextOccurrenceOfHour(new Date('2026-06-15T10:00:00Z'), 9);
    expect(result.toISOString()).toBe('2026-06-16T09:00:00.000Z');
  });
});
