import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

import {
  type AnalyticsNode,
  type CfdBucket,
  type CfdSeries,
  MAX_BUCKETS,
  MIN_SPAN_MS,
} from './contract';

type GraphNode = AnalyticsNode;

/**
 * Pure Cumulative Flow (CFD) metric (FR-006). For a requested time range and bucket size, returns an
 * ordered series of buckets, each carrying a per-status CUMULATIVE arrived-count, plus the ordered
 * status bands (every distinct status encountered, in stable first-seen order).
 *
 * Status-transition timing is approximated from node `created`/`updated`/`status` per the spec's
 * Assumptions (NovaFlow has no status-history model today): an item is counted as having "arrived in"
 * its current status at its `updated` time. The cumulative-per-band count is therefore non-decreasing
 * across buckets — the CFD invariant the unit test asserts.
 *
 * Soft-deleted / unparseable / inverted-timestamp nodes are excluded (FR-013), never throw.
 * Bad range (end ≤ start) or non-positive bucket → typed ValidationFailedError, never a raw throw.
 * The bucket count is clamped to MAX_BUCKETS so a pathological range can never allocate unboundedly.
 */
export interface CfdOptions {
  start: number;
  end: number;
  bucketMs: number;
}

function arrivedAt(task: GraphNode): number | undefined {
  const created = Date.parse(task.created);
  const updated = Date.parse(task.updated);
  if (Number.isNaN(created) || Number.isNaN(updated) || updated < created) return undefined;
  return updated;
}

export function cumulativeFlow(nodes: readonly GraphNode[], opts: CfdOptions): CfdSeries {
  if (!Number.isFinite(opts.start) || !Number.isFinite(opts.end)) {
    throw new ValidationFailedError('CFD range start/end must be finite epoch-ms');
  }
  if (opts.end <= opts.start) {
    throw new ValidationFailedError('CFD range end must be after start', {
      start: opts.start,
      end: opts.end,
    });
  }
  if (!Number.isFinite(opts.bucketMs) || opts.bucketMs < MIN_SPAN_MS) {
    throw new ValidationFailedError('CFD bucket size must be a positive number of ms', {
      bucketMs: opts.bucketMs,
    });
  }

  const span = opts.end - opts.start;
  // Number of bucket right-edges from start (exclusive) up to and including end; clamp the count.
  let bucketCount = Math.ceil(span / opts.bucketMs);
  if (bucketCount > MAX_BUCKETS) bucketCount = MAX_BUCKETS;
  if (bucketCount < 1) bucketCount = 1;

  // Collect arrivals, building the band order (stable first-seen) over LIVE, parseable nodes only.
  const bands: string[] = [];
  const bandSeen = new Set<string>();
  const arrivals: Array<{ t: number; status: string }> = [];
  for (const node of nodes) {
    if (node.deleted !== null) continue;
    const status = node.properties['status'];
    if (typeof status !== 'string') continue;
    const t = arrivedAt(node);
    if (t === undefined) continue;
    if (!bandSeen.has(status)) {
      bandSeen.add(status);
      bands.push(status);
    }
    arrivals.push({ t, status });
  }
  bands.sort();

  const buckets: CfdBucket[] = [];
  for (let i = 0; i < bucketCount; i += 1) {
    const edge = i === bucketCount - 1 ? opts.end : opts.start + (i + 1) * opts.bucketMs;
    const counts: Record<string, number> = {};
    for (const band of bands) counts[band] = 0;
    for (const a of arrivals) {
      // Cumulative: an item counts in this bucket if it arrived at-or-before this bucket's edge.
      if (a.t <= edge) counts[a.status] = (counts[a.status] ?? 0) + 1;
    }
    buckets.push({ t: edge, counts });
  }

  return { bands, buckets };
}
