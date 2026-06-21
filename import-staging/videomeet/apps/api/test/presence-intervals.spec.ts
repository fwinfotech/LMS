/**
 * T023 — unit-tests the pure presence-interval union/normalization (presence-intervals.ts):
 * overlapping segments → true union (no double-count), contiguous → merged (no under-count),
 * disjoint → summed (the offline gap excluded). SC-003.
 */
import { describe, expect, it } from 'vitest';
import {
  summarizePresence,
  type PresenceInterval,
} from '../src/attendance/presence-intervals.js';

const t = (min: number): number => min * 60_000; // minutes → ms

describe('summarizePresence — segment union normalization (SC-003)', () => {
  it('disjoint segments are summed and the gap is excluded (not wall-clock)', () => {
    // present 0–10, dropped 10–20, present 20–30 → credited 20m, wall-clock would be 30m.
    const intervals: PresenceInterval[] = [
      { startMs: t(0), endMs: t(10), kind: 'MAIN' },
      { startMs: t(20), endMs: t(30), kind: 'MAIN' },
    ];
    const s = summarizePresence(intervals);
    expect(s.creditedDurationSec).toBe(20 * 60);
    expect(s.firstJoinMs).toBe(t(0));
    expect(s.lastLeaveMs).toBe(t(30));
    expect(s.segmentCount).toBe(2);
    // The wall-clock span (30m) over-counts; the credited sum (20m) is less.
    expect(s.creditedDurationSec).toBeLessThan((s.lastLeaveMs! - s.firstJoinMs!) / 1000);
  });

  it('overlapping segments are not double-counted (true union)', () => {
    const intervals: PresenceInterval[] = [
      { startMs: t(0), endMs: t(15), kind: 'MAIN' },
      { startMs: t(10), endMs: t(20), kind: 'MAIN' },
    ];
    const s = summarizePresence(intervals);
    expect(s.creditedDurationSec).toBe(20 * 60); // union 0–20, not 25
  });

  it('contiguous (touching) segments are merged (not under-counted)', () => {
    const intervals: PresenceInterval[] = [
      { startMs: t(0), endMs: t(10), kind: 'MAIN' },
      { startMs: t(10), endMs: t(20), kind: 'MAIN' },
    ];
    const s = summarizePresence(intervals);
    expect(s.creditedDurationSec).toBe(20 * 60);
  });

  it('breakout time is credited and the breakout portion excludes main overlap', () => {
    // main 0–10; breakout 5–20 → union 0–20 (20m); breakout-only portion = 20 - 10 = 10m.
    const intervals: PresenceInterval[] = [
      { startMs: t(0), endMs: t(10), kind: 'MAIN' },
      { startMs: t(5), endMs: t(20), kind: 'BREAKOUT' },
    ];
    const s = summarizePresence(intervals);
    expect(s.creditedDurationSec).toBe(20 * 60);
    expect(s.breakoutDurationSec).toBe(10 * 60);
  });

  it('no intervals → zero-duration ABSENT-shaped summary', () => {
    const s = summarizePresence([]);
    expect(s.creditedDurationSec).toBe(0);
    expect(s.firstJoinMs).toBeNull();
    expect(s.segmentCount).toBe(0);
  });

  it('zero/negative-length intervals are dropped', () => {
    const s = summarizePresence([{ startMs: t(5), endMs: t(5), kind: 'MAIN' }]);
    expect(s.creditedDurationSec).toBe(0);
    expect(s.segmentCount).toBe(0);
  });
});
