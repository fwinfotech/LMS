import { describe, expect, it } from 'vitest';

import { agingWip } from './aging';
import type { AnalyticsNode as GraphNode } from './contract';

/**
 * T024 (US4): each in-progress item's age equals `now - created`; configurable age bands count
 * correctly; all-done → empty list (not an error); unparseable / inverted timestamps are excluded
 * rather than corrupting the result. (FR-007, FR-013)
 */
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const NOW = Date.UTC(2026, 5, 18);

function node(id: string, status: string, createdAgoMs: number): GraphNode {
  return {

    properties: { status },
    created: new Date(NOW - createdAgoMs).toISOString(),
    updated: new Date(NOW).toISOString(),
    deleted: null,
  };
}

describe('aging: agingWip', () => {
  it('reports each in-progress item age = now - created', () => {
    const summary = agingWip([node('a', 'open', 3 * DAY), node('b', 'in_progress', 10 * DAY)], {
      now: NOW,
    });
    const ages = summary.items.map((i) => i.ageMs).sort((x, y) => x - y);
    expect(ages).toEqual([3 * DAY, 10 * DAY]);
  });

  it('counts items into the default bands (<1w / 1-2w / 2-4w / >4w)', () => {
    const summary = agingWip(
      [
        node('a', 'open', 2 * DAY), // <1w
        node('b', 'open', 10 * DAY), // 1-2w
        node('c', 'open', 20 * DAY), // 2-4w
        node('d', 'open', 40 * DAY), // >4w
        node('e', 'open', 3 * DAY), // <1w
      ],
      { now: NOW },
    );
    expect(summary.bands.map((b) => b.label)).toEqual(['<1w', '1-2w', '2-4w', '>4w']);
    expect(summary.bandCounts).toEqual([2, 1, 1, 1]);
  });

  it('honors caller-specified age bands', () => {
    const summary = agingWip([node('a', 'open', 2 * DAY), node('b', 'open', 20 * DAY)], {
      now: NOW,
      ageBands: [
        { label: 'fresh', maxAgeMs: WEEK },
        { label: 'stale', maxAgeMs: null },
      ],
    });
    expect(summary.bandCounts).toEqual([1, 1]);
  });

  it('excludes done items — all-done → empty list (not an error)', () => {
    const summary = agingWip([node('a', 'done', 5 * DAY), node('b', 'done', 5 * DAY)], { now: NOW });
    expect(summary.items).toEqual([]);
    expect(summary.bandCounts.every((c) => c === 0)).toBe(true);
  });

  it('honors a custom done status', () => {
    const summary = agingWip([node('a', 'shipped', 5 * DAY), node('b', 'open', 5 * DAY)], {
      now: NOW,
      doneStatus: 'shipped',
    });
    expect(summary.items).toHaveLength(1);
  });

  it('excludes soft-deleted, unparseable, and inverted (created-in-future) items (FR-013)', () => {
    const bad: GraphNode[] = [
      { ...node('a', 'open', 5 * DAY), deleted: 't' },
      { ...node('b', 'open', 5 * DAY), created: 'nope' },
      { ...node('c', 'open', 5 * DAY), created: new Date(NOW + DAY).toISOString() },
    ];
    const summary = agingWip(bad, { now: NOW });
    expect(summary.items).toEqual([]);
  });

  it('sorts items oldest first so the stalest WIP is at the head', () => {
    const summary = agingWip([node('a', 'open', 2 * DAY), node('b', 'open', 9 * DAY)], { now: NOW });
    expect(summary.items[0]!.ageMs).toBe(9 * DAY);
  });

  it('carries no node id or properties in the items (no-raw-node-leakage, FR-003)', () => {
    const summary = agingWip([node('a', 'open', 5 * DAY)], { now: NOW });
    const item = summary.items[0]!;
    expect(Object.keys(item).sort()).toEqual(['ageMs', 'band']);
  });
});
