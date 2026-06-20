import type { GraphNode } from '@novaflow/api-client';
import { monteCarloCompletion } from '@novaflow/forecasting';
import { describe, expect, it } from 'vitest';

import { backlogCount, cycleTimes, throughputByPeriod } from './insights';

/**
 * FORECAST (PRD §1 delivery analytics): the inputs derived from the task graph are correct, and the
 * Monte Carlo forecast over them is reproducible (seeded) and monotonic (P85 ≥ P50). A forecast that
 * jumps around or inverts its percentiles can't be trusted for planning.
 */
const NOW = Date.UTC(2026, 5, 18);
const DAY = 86_400_000;

function task(id: string, status: string, agoDays = 0): GraphNode {
  const updated = new Date(NOW - agoDays * DAY).toISOString();
  return { id, workspaceId: 'w', type: 'Task', properties: { status }, created: new Date(NOW - (agoDays + 2) * DAY).toISOString(), updated, createdBy: null, deleted: null };
}

// Deterministic PRNG (mulberry32) so the seeded forecast is reproducible.
function mulberry32(seed: number): () => number {
  let s = seed;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('INVARIANT FORECAST', () => {
  it('counts the backlog (not-done, not-deleted)', () => {
    const tasks = [task('a', 'open'), task('b', 'in_progress'), task('c', 'done'), { ...task('d', 'open'), deleted: 't' }];
    expect(backlogCount(tasks)).toBe(2);
  });

  it('buckets throughput per period, most-recent last', () => {
    const tasks = [task('a', 'done', 1), task('b', 'done', 2), task('c', 'done', 3), task('d', 'done', 9), task('e', 'done', 10), task('f', 'open', 1)];
    expect(throughputByPeriod(tasks, { periods: 4, now: NOW })).toEqual([0, 0, 2, 3]);
  });

  it('computes cycle times in days for done tasks', () => {
    // created is agoDays+2, updated is agoDays → 2-day cycle.
    expect(cycleTimes([task('a', 'done', 0), task('b', 'open', 0)])).toEqual([2]);
  });

  it('Monte Carlo forecast is reproducible (seeded) and monotonic (P85 ≥ P50)', () => {
    const samples = [3, 5, 4, 6, 2, 5, 4, 3, 6, 4, 5, 3]; // ≥10 periods of history
    const f1 = monteCarloCompletion({ backlog: 40, throughputSamples: samples, runs: 500, random: mulberry32(42) });
    const f2 = monteCarloCompletion({ backlog: 40, throughputSamples: samples, runs: 500, random: mulberry32(42) });
    expect(f1.p85).toBeGreaterThanOrEqual(f1.p50); // monotonic
    expect(f2).toEqual(f1); // reproducible with the same seed
  });
});
