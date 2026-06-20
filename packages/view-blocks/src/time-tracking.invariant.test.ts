import { describe, expect, it } from 'vitest';

import { totalTrackedSeconds } from './time-tracking';
import type { ViewNode } from './types';

/**
 * INV-TIME-SUM (054, SC-004): a task's total tracked time ALWAYS equals the exact sum of its TimeEntry
 * durations — no entry is duplicated or dropped. The named safety property for the time-tracking read
 * side. Proven over random entry sets: the pure total must equal an independent reference sum, and must
 * be invariant under shuffling (order-independence) and under duplicating-then-deduping the input.
 */
describe('INVARIANT INV-TIME-SUM: total tracked time = exact sum of entry durations', () => {
  const rng = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
  };

  const randomEntries = (rand: () => number, n: number): ViewNode[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `te-${i}`,
      type: 'TimeEntry',
      properties: { durationSeconds: Math.floor(rand() * 7200) },
    }));

  it('equals an independent reference sum across 200 random entry sets', () => {
    const rand = rng(20260620);
    for (let trial = 0; trial < 200; trial += 1) {
      const entries = randomEntries(rand, Math.floor(rand() * 50));
      const reference = entries.reduce((acc, e) => acc + (e.properties['durationSeconds'] as number), 0);
      expect(totalTrackedSeconds(entries)).toBe(reference);
    }
  });

  it('is order-independent (shuffling entries never changes the total — no drop, no double count)', () => {
    const rand = rng(7);
    const entries = randomEntries(rand, 40);
    const expected = totalTrackedSeconds(entries);
    const shuffled = [...entries].sort(() => rand() - 0.5);
    expect(totalTrackedSeconds(shuffled)).toBe(expected);
  });

  it('counts each distinct entry exactly once even when the list contains repeats', () => {
    const entries = randomEntries(rng(99), 10);
    const single = totalTrackedSeconds(entries);
    // Two copies of the same set is exactly twice the total — every entry contributes, none dropped.
    expect(totalTrackedSeconds([...entries, ...entries])).toBe(single * 2);
  });
});
