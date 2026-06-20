import { cycleTimeStats } from '@novaflow/forecasting';
import { describe, expect, it } from 'vitest';

import { computeAnalytics } from './compute';
import type { AnalyticsNode as GraphNode } from './contract';
import { cycleTimes, throughputByPeriod } from './derive';
import { parseAnalyticsRequest } from './index';

/**
 * T008 (US1): the compute entry point returns forecast + cycle-time + throughput equal to the pure
 * functions for fixed inputs; deterministic given a fixed seed (two calls byte-equal);
 * INSUFFICIENT_HISTORY marker (not a throw) when <10 throughput windows; empty graph → zeroed
 * metrics. (FR-002, FR-010, FR-012, SC-008)
 */
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const NOW = Date.UTC(2026, 5, 18);

function task(id: string, status: string, completedAgoWeeks: number, cycleDays = 2): GraphNode {
  const updated = new Date(NOW - completedAgoWeeks * WEEK).toISOString();
  return {

    properties: { status },
    created: new Date(NOW - completedAgoWeeks * WEEK - cycleDays * DAY).toISOString(),
    updated,
    deleted: null,
  };
}

/** A graph with ≥10 weekly windows each holding a completion, plus a non-empty backlog. */
function richGraph(): GraphNode[] {
  const done: GraphNode[] = [];
  for (let w = 0; w < 12; w += 1) done.push(task(`d${w}`, 'done', w, (w % 3) + 1));
  const backlog = [task('o1', 'open', 0), task('o2', 'open', 0), task('o3', 'in_progress', 0)];
  return [...done, ...backlog];
}

describe('compute: computeAnalytics', () => {
  it('returns forecast + cycle-time + throughput equal to the pure functions for fixed inputs', () => {
    const nodes = richGraph();
    const req = parseAnalyticsRequest({ now: NOW, periods: 12, seed: 42 });
    const summary = computeAnalytics(nodes, req);

    const expectedSamples = throughputByPeriod(nodes, { periods: 12, now: NOW, periodMs: WEEK });
    expect(summary.throughput?.counts).toEqual(expectedSamples);

    const expectedCycle = cycleTimeStats(cycleTimes(nodes));
    expect(summary.cycleTime).toEqual(expectedCycle);

    expect(summary.forecast && 'p50' in summary.forecast).toBe(true);
    if (summary.forecast && 'p50' in summary.forecast) {
      expect(summary.forecast.p85).toBeGreaterThanOrEqual(summary.forecast.p50);
    }
    expect(summary.backlog).toBe(3);
  });

  it('is deterministic given a fixed seed (two calls byte-equal)', () => {
    const nodes = richGraph();
    const req = parseAnalyticsRequest({ now: NOW, periods: 12, seed: 7 });
    const a = computeAnalytics(nodes, req);
    const b = computeAnalytics(nodes, req);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('reports INSUFFICIENT_HISTORY (not a throw) when <10 throughput windows, other metrics present', () => {
    const nodes = [task('d', 'done', 0), task('o', 'open', 0)];
    const req = parseAnalyticsRequest({ now: NOW, periods: 4 });
    const summary = computeAnalytics(nodes, req);
    expect(summary.forecast).toEqual({ unavailable: true, reason: 'INSUFFICIENT_HISTORY' });
    expect(summary.cycleTime).toBeDefined();
    expect(summary.throughput).toBeDefined();
  });

  it('zeroes metrics for an empty graph (not an error)', () => {
    const req = parseAnalyticsRequest({ now: NOW, periods: 4 });
    const summary = computeAnalytics([], req);
    expect(summary.backlog).toBe(0);
    expect(summary.cycleTime).toEqual({ p50: 0, p85: 0, p95: 0, count: 0 });
    expect(summary.throughput?.counts).toEqual([0, 0, 0, 0]);
    expect(summary.forecast).toEqual({ unavailable: true, reason: 'INSUFFICIENT_HISTORY' });
  });

  it('honors the metrics selector — only requested sections are computed (FR-016)', () => {
    const nodes = richGraph();
    const req = parseAnalyticsRequest({ now: NOW, metrics: ['cycleTime'] });
    const summary = computeAnalytics(nodes, req);
    expect(summary.cycleTime).toBeDefined();
    expect(summary.forecast).toBeUndefined();
    expect(summary.throughput).toBeUndefined();
    expect(summary.cfd).toBeUndefined();
    expect(summary.aging).toBeUndefined();
  });

  it('includes CFD and aging in the full summary', () => {
    const nodes = richGraph();
    const summary = computeAnalytics(nodes, parseAnalyticsRequest({ now: NOW }));
    expect(summary.cfd?.buckets.length).toBeGreaterThan(0);
    expect(summary.aging?.bandCounts).toBeDefined();
  });
});
