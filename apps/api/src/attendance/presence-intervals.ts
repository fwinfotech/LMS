/**
 * T020 — pure presence-interval math (the segment-sum core; FR-002..FR-006). Kept in a
 * dependency-free module so the union/normalization is unit-testable in isolation
 * (SC-002/SC-003). An interval is a half-open [start, end) range in ms; `kind`
 * distinguishes MAIN-room from BREAKOUT presence so the breakout portion is reportable.
 *
 * The credited total is the UNION of present time (overlapping/contiguous intervals
 * merged once — never double-counted, never under-counted), NOT the wall-clock span from
 * the earliest start to the latest end (which would over-count an offline gap between a
 * drop and a reconnect).
 */

export type PresenceKind = 'MAIN' | 'BREAKOUT';

export interface PresenceInterval {
  startMs: number;
  endMs: number;
  kind: PresenceKind;
}

export interface PresenceSummary {
  /** Σ of the merged (union) intervals, in seconds — the credited duration. */
  creditedDurationSec: number;
  /** The breakout portion of the credited total, in seconds (explainability). */
  breakoutDurationSec: number;
  /** Earliest interval start (ms) or null when there are no valid intervals. */
  firstJoinMs: number | null;
  /** Latest interval end (ms) or null when there are no valid intervals. */
  lastLeaveMs: number | null;
  /** Count of distinct (pre-merge) valid present intervals — a continuity signal. */
  segmentCount: number;
}

/** A merged half-open interval after union-normalization. */
interface MergedInterval {
  startMs: number;
  endMs: number;
}

/** Drop zero/negative-length intervals (end <= start) and clamp to integers. */
function validIntervals(intervals: readonly PresenceInterval[]): PresenceInterval[] {
  return intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .map((i) => ({ startMs: Math.floor(i.startMs), endMs: Math.floor(i.endMs), kind: i.kind }));
}

/** Union-merge a set of half-open intervals (sort by start, coalesce overlap/touch). */
function unionMerge(intervals: readonly { startMs: number; endMs: number }[]): MergedInterval[] {
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: MergedInterval[] = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    // Contiguous (cur.start <= last.end) OR overlapping ⇒ extend the open interval.
    if (last !== undefined && cur.startMs <= last.endMs) {
      if (cur.endMs > last.endMs) last.endMs = cur.endMs;
    } else {
      merged.push({ startMs: cur.startMs, endMs: cur.endMs });
    }
  }
  return merged;
}

/** Total ms covered by a set of merged (non-overlapping) intervals. */
function totalMs(merged: readonly MergedInterval[]): number {
  return merged.reduce((sum, m) => sum + (m.endMs - m.startMs), 0);
}

/**
 * Compute the segment-sum summary from a participant's present intervals. The credited
 * total is the union of ALL present time (main-room + breakout). The breakout portion is
 * the union of breakout-time MINUS the part that already overlaps main-room time (so a
 * participant cannot be double-credited; breakout time that coincides with a main-room
 * segment is counted once, attributed to main-room presence for the breakout figure).
 */
export function summarizePresence(
  intervals: readonly PresenceInterval[],
): PresenceSummary {
  const valid = validIntervals(intervals);
  if (valid.length === 0) {
    return {
      creditedDurationSec: 0,
      breakoutDurationSec: 0,
      firstJoinMs: null,
      lastLeaveMs: null,
      segmentCount: 0,
    };
  }

  const allMerged = unionMerge(valid);
  const creditedMs = totalMs(allMerged);

  // The credited total minus the union of MAIN-only time = the breakout-only contribution.
  const mainMerged = unionMerge(valid.filter((i) => i.kind === 'MAIN'));
  const mainMs = totalMs(mainMerged);
  const breakoutMs = creditedMs - mainMs;

  const firstJoinMs = Math.min(...valid.map((i) => i.startMs));
  const lastLeaveMs = Math.max(...valid.map((i) => i.endMs));

  return {
    creditedDurationSec: Math.round(creditedMs / 1000),
    breakoutDurationSec: Math.round(breakoutMs / 1000),
    firstJoinMs,
    lastLeaveMs,
    segmentCount: valid.length,
  };
}
