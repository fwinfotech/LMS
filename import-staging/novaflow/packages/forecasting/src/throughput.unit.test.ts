import { describe, expect, it } from 'vitest';

import { type CompletionEvent, projectThroughput } from './throughput';

const DAY = 86_400_000;
// A fixed UTC "now": 2026-06-20T12:00:00Z (a Saturday).
const NOW = Date.parse('2026-06-20T12:00:00Z');

describe('projectThroughput (T033 — per-period counts, empty series, timezone)', () => {
  it('counts completed tasks per day over the window (oldest first)', () => {
    const events: CompletionEvent[] = [
      { taskId: 'a', completedAt: Date.parse('2026-06-18T09:00:00Z') },
      { taskId: 'b', completedAt: Date.parse('2026-06-18T15:00:00Z') },
      { taskId: 'c', completedAt: Date.parse('2026-06-20T08:00:00Z') },
    ];
    const series = projectThroughput(events, { period: 'day', window: 3, nowMs: NOW });
    // Buckets: 06-18, 06-19, 06-20.
    expect(series.buckets.map((b) => b.count)).toEqual([2, 0, 1]);
    expect(series.samples).toEqual([2, 0, 1]);
    expect(series.buckets[0]!.start).toBe('2026-06-18T00:00:00.000Z');
  });

  it('returns a well-formed all-zero series for an empty window (not an error)', () => {
    const series = projectThroughput([], { period: 'day', window: 5, nowMs: NOW });
    expect(series.samples).toEqual([0, 0, 0, 0, 0]);
    expect(series.buckets).toHaveLength(5);
    expect(series.period).toBe('day');
  });

  it('ignores events outside the trailing window', () => {
    const old: CompletionEvent = { taskId: 'old', completedAt: NOW - 10 * DAY };
    const series = projectThroughput([old], { period: 'day', window: 3, nowMs: NOW });
    expect(series.samples).toEqual([0, 0, 0]);
  });

  it('buckets by week with Monday-aligned periods', () => {
    const events: CompletionEvent[] = [
      // 2026-06-15 is a Monday → start of the current week containing 06-20.
      { taskId: 'a', completedAt: Date.parse('2026-06-15T10:00:00Z') },
      { taskId: 'b', completedAt: Date.parse('2026-06-20T10:00:00Z') },
      // Previous week.
      { taskId: 'c', completedAt: Date.parse('2026-06-10T10:00:00Z') },
    ];
    const series = projectThroughput(events, { period: 'week', window: 2, nowMs: NOW });
    expect(series.samples).toEqual([1, 2]); // prev week 1, current week 2
  });

  it('is timezone-consistent: 11pm local on the prior UTC day lands in the local day', () => {
    // UTC-8: an event at 2026-06-20T06:00:00Z is 2026-06-19T22:00 local → previous local day.
    const ev: CompletionEvent = { taskId: 'x', completedAt: Date.parse('2026-06-20T06:00:00Z') };
    const series = projectThroughput([ev], { period: 'day', window: 2, nowMs: NOW, timezoneOffsetMinutes: -480 });
    // now (12:00Z = 04:00 local) is 06-20 local; buckets [06-19, 06-20]; event falls in 06-19.
    expect(series.samples).toEqual([1, 0]);
  });
});

describe('projectThroughput reopen handling (T033)', () => {
  it('counts a task completed twice in the SAME period only once (reopen-safe)', () => {
    const events: CompletionEvent[] = [
      { taskId: 't', completedAt: Date.parse('2026-06-20T08:00:00Z') },
      { taskId: 't', completedAt: Date.parse('2026-06-20T10:00:00Z') },
    ];
    const series = projectThroughput(events, { period: 'day', window: 1, nowMs: NOW });
    expect(series.samples).toEqual([1]);
  });

  it('counts a task completed in two DIFFERENT periods in each period', () => {
    const events: CompletionEvent[] = [
      { taskId: 't', completedAt: Date.parse('2026-06-19T10:00:00Z') },
      { taskId: 't', completedAt: Date.parse('2026-06-20T10:00:00Z') },
    ];
    const series = projectThroughput(events, { period: 'day', window: 2, nowMs: NOW });
    expect(series.samples).toEqual([1, 1]);
  });
});
