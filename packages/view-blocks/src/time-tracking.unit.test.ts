import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { MAX_TIME_ENTRY_SECONDS, totalTrackedSeconds, validateTimeEntry } from './time-tracking';
import type { ViewNode } from './types';

const te = (id: string, durationSeconds: number): ViewNode => ({
  id,
  type: 'TimeEntry',
  properties: { durationSeconds },
});

describe('validateTimeEntry (T009 — typed codes, never a 500)', () => {
  it('accepts a well-formed entry', () => {
    expect(() =>
      validateTimeEntry({ startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: 1500 }),
    ).not.toThrow();
  });

  it('rejects end < start with reason time_entry.end_before_start', () => {
    try {
      validateTimeEntry({ startedAt: '2026-06-20T10:00:00Z', endedAt: '2026-06-20T09:00:00Z', durationSeconds: 0 });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationFailedError);
      expect((err as ValidationFailedError).details).toEqual({ reason: 'time_entry.end_before_start' });
    }
  });

  it('accepts end === start (zero-length boundary)', () => {
    expect(() =>
      validateTimeEntry({ startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:00:00Z', durationSeconds: 0 }),
    ).not.toThrow();
  });

  it('rejects a negative duration with reason time_entry.duration_negative', () => {
    try {
      validateTimeEntry({ startedAt: '2026-06-20T09:00:00Z', endedAt: '2026-06-20T09:25:00Z', durationSeconds: -1 });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as ValidationFailedError).details).toEqual({ reason: 'time_entry.duration_negative' });
    }
  });

  it('accepts exactly the 24h cap but rejects over it with reason time_entry.duration_over_cap', () => {
    expect(() =>
      validateTimeEntry({ startedAt: '2026-06-20T00:00:00Z', endedAt: '2026-06-21T00:00:00Z', durationSeconds: MAX_TIME_ENTRY_SECONDS }),
    ).not.toThrow();
    try {
      validateTimeEntry({ startedAt: '2026-06-20T00:00:00Z', endedAt: '2026-06-21T00:00:01Z', durationSeconds: MAX_TIME_ENTRY_SECONDS + 1 });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as ValidationFailedError).details).toEqual({ reason: 'time_entry.duration_over_cap' });
    }
  });
});

describe('totalTrackedSeconds (T009 — per-task total)', () => {
  it('sums the durations of its entries (25m + 15m = 40m)', () => {
    expect(totalTrackedSeconds([te('a', 1500), te('b', 900)])).toBe(2400);
  });

  it('is zero for no entries', () => {
    expect(totalTrackedSeconds([])).toBe(0);
  });

  it('ignores malformed / negative / non-numeric durations (contribute 0)', () => {
    const bad: ViewNode = { id: 'x', type: 'TimeEntry', properties: { durationSeconds: 'oops' } };
    const neg = te('n', -5);
    expect(totalTrackedSeconds([te('a', 100), bad, neg])).toBe(100);
  });
});
