import { Injectable } from '@nestjs/common';

import type {
  CapturedSpan,
  ManifestSegment,
  PrivilegeSpan,
  RecordingManifest,
} from '../recording/recording-privilege.registry.js';

/**
 * Feature 030 — the PURE recording-manifest deriver (US2, the core invariant). Given a
 * FINALIZED recording's captured span [startedAt, stoppedAt] and the privileged spans
 * marked on it, it SUBTRACTS every privileged span and returns the DISCOVERABLE
 * segments — the served manifest. This file is PURE interval arithmetic (no DB, no
 * Nest deps in the exported function) so it is unit-tested directly.
 *
 * Guarantees (named loudly in the specs):
 *  - A privileged span [t0,t1] NEVER appears in any returned segment (US2 invariant).
 *  - Overlapping / adjacent / nested / out-of-order spans are normalized (merged) and
 *    subtracted correctly.
 *  - FAIL-CLOSED: a span still OPEN at read time (endedAt === null) excludes from its
 *    start to the recording's captured END — it never leaks the trailing bytes.
 *  - A span extending past the captured end is clamped to the captured end (a privileged
 *    interval cannot widen the served manifest).
 */

/** Clamp the captured end to a concrete Date: an unfinalized recording reads "now". */
function capturedEnd(captured: CapturedSpan, now: Date): Date {
  return captured.stoppedAt ?? now;
}

/**
 * Normalize the privileged spans against the captured window [start, end]:
 *  - drop spans entirely outside the window;
 *  - clamp each to the window (an OPEN span runs to `end` — fail-closed);
 *  - sort by start and MERGE overlapping/adjacent spans into disjoint exclusions.
 * Returns disjoint, sorted, in-window exclusion ranges.
 */
function normalizeExclusions(
  spans: readonly PrivilegeSpan[],
  start: Date,
  end: Date,
): { start: number; end: number }[] {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const ranges: { start: number; end: number }[] = [];

  for (const span of spans) {
    // FAIL-CLOSED: an OPEN span (endedAt null) excludes to the captured end.
    const rawStart = span.startedAt.getTime();
    const rawEnd = span.endedAt === null ? endMs : span.endedAt.getTime();
    // Clamp to the captured window; a privileged span never widens the manifest.
    const s = Math.max(rawStart, startMs);
    const e = Math.min(rawEnd, endMs);
    if (e <= s) continue; // entirely outside / zero-width within the window
    ranges.push({ start: s, end: e });
  }

  ranges.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: { start: number; end: number }[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    // Merge overlapping AND adjacent (last.end >= r.start) exclusions.
    if (last !== undefined && r.start <= last.end) {
      if (r.end > last.end) last.end = r.end;
    } else {
      merged.push({ start: r.start, end: r.end });
    }
  }
  return merged;
}

/**
 * PURE: the captured window MINUS the (normalized) privileged exclusions = the
 * discoverable segments. Used by the service AND unit-tested directly.
 */
export function deriveManifestSegments(
  captured: CapturedSpan,
  privileged: readonly PrivilegeSpan[],
  now: Date = new Date(),
): { segments: ManifestSegment[]; hasPrivilegedExclusion: boolean } {
  const start = captured.startedAt;
  const end = capturedEnd(captured, now);
  const startMs = start.getTime();
  const endMs = end.getTime();

  // A degenerate / inverted captured window yields no discoverable bytes.
  if (endMs <= startMs) {
    const anyExclusion = normalizeExclusions(privileged, start, end).length > 0;
    return { segments: [], hasPrivilegedExclusion: anyExclusion };
  }

  const exclusions = normalizeExclusions(privileged, start, end);
  const segments: ManifestSegment[] = [];

  let cursor = startMs;
  for (const ex of exclusions) {
    if (ex.start > cursor) {
      segments.push({ startedAt: new Date(cursor), endedAt: new Date(ex.start) });
    }
    cursor = Math.max(cursor, ex.end);
  }
  if (cursor < endMs) {
    segments.push({ startedAt: new Date(cursor), endedAt: new Date(endMs) });
  }

  return { segments, hasPrivilegedExclusion: exclusions.length > 0 };
}

@Injectable()
export class RecordingManifestService {
  /**
   * Assemble the served {@link RecordingManifest} for a recording: the captured span
   * MINUS the privileged spans. Pure (delegates to {@link deriveManifestSegments}); the
   * caller resolves the captured span + the privileged spans (org-scoped) and the seal
   * gate before invoking this.
   */
  build(input: {
    recordingId: string;
    captured: CapturedSpan;
    privileged: readonly PrivilegeSpan[];
    now?: Date;
  }): RecordingManifest {
    const now = input.now ?? new Date();
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(
      input.captured,
      input.privileged,
      now,
    );
    return {
      recordingId: input.recordingId,
      capturedStartedAt: input.captured.startedAt,
      capturedEndedAt: capturedEnd(input.captured, now),
      segments,
      hasPrivilegedExclusion,
    };
  }
}
