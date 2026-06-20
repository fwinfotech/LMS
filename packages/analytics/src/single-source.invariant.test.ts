import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cycleTimeStats } from '@novaflow/forecasting';
import { describe, expect, it } from 'vitest';

import { agingWip } from './aging';
import { cumulativeFlow } from './cfd';
import { computeAnalytics } from './compute';
import type { AnalyticsNode as GraphNode } from './contract';
import { backlogCount, cycleTimes, throughputByPeriod } from './derive';
import { parseAnalyticsRequest } from './index';

/**
 * INVARIANT: single-source-of-math (T017, FR-004/FR-005, SC-002/SC-004/SC-005).
 *
 * For a fixed node set + now + period config + seed, `computeAnalytics(...)` and the standalone
 * derivation/metric helpers produce byte-for-byte identical metric values — i.e. the route (which
 * calls computeAnalytics) and any client (which can call the helpers) agree exactly. And each metric
 * has exactly ONE implementation in the repo: the helpers/compute here are the only source; the old
 * `apps/web/src/lib/insights.ts` no longer holds the math.
 */
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const NOW = Date.UTC(2026, 5, 18);

function task(id: string, status: string, agoWeeks: number, cycleDays = 2): GraphNode {
  return {

    properties: { status },
    created: new Date(NOW - agoWeeks * WEEK - cycleDays * DAY).toISOString(),
    updated: new Date(NOW - agoWeeks * WEEK).toISOString(),
    deleted: null,
  };
}

function graph(): GraphNode[] {
  const out: GraphNode[] = [];
  for (let w = 0; w < 12; w += 1) out.push(task(`d${w}`, 'done', w, (w % 4) + 1));
  out.push(task('o1', 'open', 0), task('o2', 'in_progress', 0));
  return out;
}

describe('INVARIANT single-source-of-math', () => {
  it('computeAnalytics agrees byte-for-byte with the standalone helpers on identical inputs', () => {
    const nodes = graph();
    const req = parseAnalyticsRequest({
      now: NOW,
      periods: 12,
      periodMs: WEEK,
      seed: 99,
      cfd: { start: NOW - 12 * WEEK, end: NOW, bucketMs: WEEK },
    });
    const summary = computeAnalytics(nodes, req);

    // backlog
    expect(summary.backlog).toBe(backlogCount(nodes));
    // throughput
    expect(summary.throughput?.counts).toEqual(
      throughputByPeriod(nodes, { periods: 12, now: NOW, periodMs: WEEK }),
    );
    // cycle-time
    expect(summary.cycleTime).toEqual(cycleTimeStats(cycleTimes(nodes)));
    // cfd
    expect(summary.cfd).toEqual(
      cumulativeFlow(nodes, { start: NOW - 12 * WEEK, end: NOW, bucketMs: WEEK }),
    );
    // aging
    expect(summary.aging).toEqual(agingWip(nodes, { now: NOW }));
  });

  it('proves byte-equality via JSON serialization of compute vs hand-composed helpers', () => {
    const nodes = graph();
    const req = parseAnalyticsRequest({ now: NOW, periods: 12, periodMs: WEEK });
    const fromCompute = computeAnalytics(nodes, req);
    const handComposed = {
      backlog: backlogCount(nodes),
      throughput: throughputByPeriod(nodes, { periods: 12, now: NOW, periodMs: WEEK }),
      cycleTime: cycleTimeStats(cycleTimes(nodes)),
    };
    expect(JSON.stringify(fromCompute.throughput?.counts)).toEqual(
      JSON.stringify(handComposed.throughput),
    );
    expect(JSON.stringify(fromCompute.cycleTime)).toEqual(JSON.stringify(handComposed.cycleTime));
    expect(fromCompute.backlog).toBe(handComposed.backlog);
  });

  it('the web app no longer holds a second copy of the metric math (exactly one implementation)', () => {
    // SC-004: the old app-local source is a thin re-export shim from @novaflow/analytics, not the math.
    const here = dirname(fileURLToPath(import.meta.url));
    const insightsPath = join(here, '..', '..', '..', 'apps', 'web', 'src', 'lib', 'insights.ts');
    const src = readFileSync(insightsPath, 'utf8');
    // The shim re-exports from the shared package and contains none of the math bodies.
    expect(src).toContain('@novaflow/analytics');
    expect(src).not.toMatch(/function\s+backlogCount/);
    expect(src).not.toMatch(/function\s+throughputByPeriod/);
    expect(src).not.toMatch(/function\s+cycleTimes/);
  });
});
