import { describe, expect, it } from 'vitest';

import {
  cycleTimeStats,
  monteCarloCompletion,
  percentile,
  throughputAverage,
} from './forecast';
import { type CompletionEvent, projectThroughput } from './throughput';

describe('percentile', () => {
  it('returns sane nearest-rank values', () => {
    const sorted = [1, 2, 3, 4] as const;
    // rank = ceil(0.5 * 4) = 2 -> index 1 -> 2
    expect(percentile(sorted, 0.5)).toBe(2);
    // rank = ceil(0.85 * 4) = 4 -> index 3 -> 4
    expect(percentile(sorted, 0.85)).toBe(4);
  });

  it('clamps the extremes', () => {
    const sorted = [10, 20, 30] as const;
    expect(percentile(sorted, 0)).toBe(10);
    expect(percentile(sorted, 1)).toBe(30);
  });

  it('throws on an empty array', () => {
    expect(() => percentile([], 0.5)).toThrow(RangeError);
  });
});

describe('cycleTimeStats', () => {
  it('returns the expected count and ordered percentiles', () => {
    const stats = cycleTimeStats([5, 1, 3, 2, 4, 6, 8, 7, 10, 9]);
    expect(stats.count).toBe(10);
    expect(stats.p50).toBeLessThanOrEqual(stats.p85);
    expect(stats.p85).toBeLessThanOrEqual(stats.p95);
  });
});

describe('throughputAverage', () => {
  it('computes the mean', () => {
    expect(throughputAverage([2, 4])).toBe(3);
  });

  it('returns 0 for an empty array', () => {
    expect(throughputAverage([])).toBe(0);
  });
});

// 054 T035: the real throughput projection feeds forecasting directly via `samples` →
// `throughputSamples`. When completions exist the forecast reports samplesUsed > 0 reflecting real data;
// an empty/zero series is handled without error at the contract boundary (SC-009).
describe('forecast fed by the real throughput series (T035)', () => {
  const NOW = Date.parse('2026-06-20T12:00:00Z');

  it('reports samplesUsed > 0 when completions exist', () => {
    // 12 days of completions (1 per day) → a 12-sample series with positives.
    const events: CompletionEvent[] = Array.from({ length: 12 }, (_, i) => ({
      taskId: `t${i}`,
      completedAt: NOW - i * 86_400_000,
    }));
    const series = projectThroughput(events, { period: 'day', window: 12, nowMs: NOW });
    expect(series.samples.length).toBe(12);
    const forecast = monteCarloCompletion({
      backlog: 10,
      throughputSamples: series.samples,
      runs: 200,
      random: (() => {
        let s = 1;
        return () => {
          s = (s * 1103515245 + 12345) % 2 ** 31;
          return s / 2 ** 31;
        };
      })(),
    });
    expect(forecast.samplesUsed).toBeGreaterThan(0);
    expect(forecast.samplesUsed).toBe(12);
  });

  it('an empty window yields a well-formed all-zero series (no error to produce it)', () => {
    const series = projectThroughput([], { period: 'day', window: 12, nowMs: NOW });
    expect(series.samples).toEqual(Array(12).fill(0));
    // The series itself is well-formed and non-throwing; the Monte-Carlo engine (epic 048) owns the
    // all-zero guard and rejects it with a typed error rather than looping — proving the empty case is
    // handled at the contract boundary, never as a 500.
    expect(() => monteCarloCompletion({ backlog: 5, throughputSamples: series.samples })).toThrow();
  });
});
