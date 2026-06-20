import { describe, expect, it } from 'vitest';

import type { AnalyticsNode as GraphNode } from './contract';
import { backlogCount, cycleTimes, throughputByPeriod } from './derive';

/**
 * T015 (US2): the promoted helpers reproduce the old `apps/web/src/lib/insights.ts` behavior —
 * the original invariant cases are ported here, plus the soft-delete / unparseable / inverted-time
 * exclusions the spec requires across the live metrics (FR-005, FR-013, SC-002).
 */
const NOW = Date.UTC(2026, 5, 18);
const DAY = 86_400_000;

function task(id: string, status: string, agoDays = 0): GraphNode {
  const updated = new Date(NOW - agoDays * DAY).toISOString();
  return {

    properties: { status },
    created: new Date(NOW - (agoDays + 2) * DAY).toISOString(),
    updated,
    deleted: null,
  };
}

describe('derive: backlogCount', () => {
  it('counts the backlog (not-done, not-deleted) — ported from insights.invariant', () => {
    const tasks = [
      task('a', 'open'),
      task('b', 'in_progress'),
      task('c', 'done'),
      { ...task('d', 'open'), deleted: 't' },
    ];
    expect(backlogCount(tasks)).toBe(2);
  });

  it('honors a custom done status', () => {
    expect(backlogCount([task('a', 'shipped'), task('b', 'open')], 'shipped')).toBe(1);
  });
});

describe('derive: throughputByPeriod', () => {
  it('buckets throughput per period, most-recent last — ported from insights.invariant', () => {
    const tasks = [
      task('a', 'done', 1),
      task('b', 'done', 2),
      task('c', 'done', 3),
      task('d', 'done', 9),
      task('e', 'done', 10),
      task('f', 'open', 1),
    ];
    expect(throughputByPeriod(tasks, { periods: 4, now: NOW })).toEqual([0, 0, 2, 3]);
  });

  it('excludes soft-deleted, future-completed, and non-done from throughput (FR-013)', () => {
    const tasks = [
      task('a', 'done', 1),
      { ...task('b', 'done', 1), deleted: 't' }, // soft-deleted
      { ...task('c', 'done', 1), updated: new Date(NOW + DAY).toISOString() }, // future
    ];
    expect(throughputByPeriod(tasks, { periods: 2, now: NOW })).toEqual([0, 1]);
  });

  it('drops a node whose updated timestamp is unparseable', () => {
    const bad = { ...task('a', 'done', 1), updated: 'not-a-date' };
    expect(throughputByPeriod([bad], { periods: 2, now: NOW })).toEqual([0, 0]);
  });
});

describe('derive: cycleTimes', () => {
  it('computes cycle times in days for done tasks — ported from insights.invariant', () => {
    // created is agoDays+2, updated is agoDays → 2-day cycle.
    expect(cycleTimes([task('a', 'done', 0), task('b', 'open', 0)])).toEqual([2]);
  });

  it('excludes inverted (updated < created), unparseable, and soft-deleted (FR-013)', () => {
    const inverted: GraphNode = {
      ...task('a', 'done', 0),
      created: new Date(NOW).toISOString(),
      updated: new Date(NOW - DAY).toISOString(),
    };
    const unparseable: GraphNode = { ...task('b', 'done', 0), created: 'nope' };
    const deleted: GraphNode = { ...task('c', 'done', 0), deleted: 't' };
    expect(cycleTimes([inverted, unparseable, deleted])).toEqual([]);
  });
});
