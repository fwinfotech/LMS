import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { cumulativeFlow } from './cfd';
import type { AnalyticsNode as GraphNode } from './contract';

/**
 * T020 (US3): ordered buckets with correct per-status cumulative counts and stable band order; empty
 * range → all-zero series (not an error); end-before-start / non-positive bucket → typed validation
 * error (no untyped throw); unknown custom statuses appear as their own bands; cumulative-per-band is
 * non-decreasing (the CFD invariant). (FR-006, SC-006)
 */
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

function node(id: string, status: string, arrivedDay: number): GraphNode {
  const updated = new Date(T0 + arrivedDay * DAY).toISOString();
  return {

    properties: { status },
    created: new Date(T0 + arrivedDay * DAY - DAY).toISOString(),
    updated,
    deleted: null,
  };
}

describe('cfd: cumulativeFlow', () => {
  it('returns ordered buckets with per-status cumulative counts and stable (sorted) band order', () => {
    const nodes = [
      node('a', 'open', 0),
      node('b', 'in_progress', 1),
      node('c', 'done', 2),
      node('d', 'open', 3),
    ];
    const series = cumulativeFlow(nodes, { start: T0, end: T0 + 4 * DAY, bucketMs: DAY });
    expect(series.bands).toEqual(['done', 'in_progress', 'open']);
    expect(series.buckets).toHaveLength(4);
    // bucket 0 edge = T0+1d → only 'a' (open@day0) and 'b' arrives at day1 (≤ edge).
    expect(series.buckets[0]!.counts).toEqual({ done: 0, in_progress: 1, open: 1 });
    // last bucket edge = end → all four counted.
    expect(series.buckets[3]!.counts).toEqual({ done: 1, in_progress: 1, open: 2 });
  });

  it('is non-decreasing per band across buckets (CFD invariant)', () => {
    const nodes = [node('a', 'open', 0), node('b', 'open', 2), node('c', 'open', 3)];
    const series = cumulativeFlow(nodes, { start: T0, end: T0 + 4 * DAY, bucketMs: DAY });
    let prev = -1;
    for (const b of series.buckets) {
      const v = b.counts['open'] ?? 0;
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('returns an all-zero/empty-band series for a range with no items (not an error)', () => {
    const series = cumulativeFlow([], { start: T0, end: T0 + 2 * DAY, bucketMs: DAY });
    expect(series.bands).toEqual([]);
    expect(series.buckets).toHaveLength(2);
    expect(series.buckets[0]!.counts).toEqual({});
  });

  it('treats unknown custom statuses as their own bands', () => {
    const nodes = [node('a', 'triage', 0), node('b', 'review', 1)];
    const series = cumulativeFlow(nodes, { start: T0, end: T0 + 2 * DAY, bucketMs: DAY });
    expect(series.bands).toEqual(['review', 'triage']);
  });

  it('excludes soft-deleted, unparseable, and inverted-timestamp nodes (FR-013)', () => {
    const bad: GraphNode[] = [
      { ...node('a', 'open', 0), deleted: 't' },
      { ...node('b', 'open', 0), updated: 'nope' },
      { ...node('c', 'open', 0), created: new Date(T0 + DAY).toISOString(), updated: new Date(T0).toISOString() },
    ];
    const series = cumulativeFlow(bad, { start: T0, end: T0 + 2 * DAY, bucketMs: DAY });
    expect(series.bands).toEqual([]);
  });

  it('rejects end-before-start with a typed ValidationFailedError', () => {
    expect(() => cumulativeFlow([], { start: T0 + DAY, end: T0, bucketMs: DAY })).toThrow(
      ValidationFailedError,
    );
  });

  it('rejects a non-positive bucket size with a typed ValidationFailedError', () => {
    expect(() => cumulativeFlow([], { start: T0, end: T0 + DAY, bucketMs: 0 })).toThrow(
      ValidationFailedError,
    );
  });

  it('clamps a pathological bucket count to the safe maximum', () => {
    // A 1-ms bucket over a huge range would be billions of buckets; the clamp bounds it.
    const series = cumulativeFlow([], { start: 0, end: 10_000_000_000, bucketMs: 1 });
    expect(series.buckets.length).toBeLessThanOrEqual(520);
  });
});
