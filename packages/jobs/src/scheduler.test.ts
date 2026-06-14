import { describe, expect, it } from 'vitest';

import { isTickMissed, nextTick } from './scheduler';

describe('scheduler', () => {
  it('detects a missed tick beyond tolerance', () => {
    const expected = new Date('2026-06-14T10:00:00.000Z');
    expect(isTickMissed(expected, new Date('2026-06-14T10:00:30.000Z'), 60_000)).toBe(false);
    expect(isTickMissed(expected, new Date('2026-06-14T10:02:00.000Z'), 60_000)).toBe(true);
  });

  it('computes the next tick at/after now', () => {
    const anchor = new Date('2026-06-14T10:00:00.000Z');
    const now = new Date('2026-06-14T10:00:01.000Z');
    expect(nextTick(anchor, 60_000, now).toISOString()).toBe('2026-06-14T10:01:00.000Z');
  });
});
