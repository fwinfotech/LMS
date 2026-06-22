import { describe, expect, it } from 'vitest';

import { type CompletionEvent, projectThroughput } from './throughput';

const NOW = Date.parse('2026-06-20T12:00:00Z');

/**
 * INV-NO-DOUBLE-COMPLETE (054, SC-008): a task completed → reopened → recompleted within a single period
 * is counted EXACTLY ONCE in that period's throughput. The named safety property for the throughput
 * projection: per-period counts are distinct task ids, so no number of within-period re-completions can
 * inflate the count. Proven across random within-period completion multisets.
 */
describe('INVARIANT INV-NO-DOUBLE-COMPLETE: a reopened-then-recompleted task counts once per period', () => {
  const rng = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
  };

  it('within one day, any multiset of re-completions of the same tasks counts each task once', () => {
    const rand = rng(54);
    const dayStart = Date.parse('2026-06-20T00:00:00Z');
    for (let trial = 0; trial < 100; trial += 1) {
      const distinctTasks = 1 + Math.floor(rand() * 6);
      const ids = Array.from({ length: distinctTasks }, (_, i) => `t${i}`);
      // Build random re-completion events: each task completes 1..5 times within the day.
      const events: CompletionEvent[] = [];
      for (const id of ids) {
        const repeats = 1 + Math.floor(rand() * 5);
        for (let r = 0; r < repeats; r += 1) {
          events.push({ taskId: id, completedAt: dayStart + Math.floor(rand() * 86_400_000) });
        }
      }
      // Shuffle so order can never matter.
      events.sort(() => rand() - 0.5);
      const series = projectThroughput(events, { period: 'day', window: 1, nowMs: NOW });
      // Exactly the number of DISTINCT tasks, regardless of how many times each was recompleted.
      expect(series.samples).toEqual([distinctTasks]);
    }
  });

  it('the explicit complete→reopen→complete sequence within a period yields a count of 1', () => {
    const events: CompletionEvent[] = [
      { taskId: 'x', completedAt: Date.parse('2026-06-20T08:00:00Z') }, // complete
      // (reopened — not a completion event)
      { taskId: 'x', completedAt: Date.parse('2026-06-20T16:00:00Z') }, // recomplete same day
    ];
    expect(projectThroughput(events, { period: 'day', window: 1, nowMs: NOW }).samples).toEqual([1]);
  });
});
