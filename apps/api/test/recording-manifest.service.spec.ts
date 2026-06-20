/**
 * Feature 030 — the PURE recording-manifest deriver unit (US2 arithmetic). THE
 * INVARIANT proven directly on the pure function: a privileged span is NEVER inside a
 * returned discoverable segment. Covers overlapping / adjacent / nested / out-of-order /
 * open-ended (FAIL-CLOSED) / out-of-window spans. No DB, no Nest — pure interval math.
 */
import { describe, expect, it } from 'vitest';
import {
  deriveManifestSegments,
} from '../src/privilege/recording-manifest.service.js';
import type {
  CapturedSpan,
  PrivilegeSpan,
} from '../src/recording/recording-privilege.registry.js';

/** A captured recording window [t0, t0+durationMs]. */
function captured(durationMs: number, base = 0): CapturedSpan {
  return { startedAt: new Date(base), stoppedAt: new Date(base + durationMs) };
}

function span(startMs: number, endMs: number | null): PrivilegeSpan {
  return { startedAt: new Date(startMs), endedAt: endMs === null ? null : new Date(endMs) };
}

/** Assert NO returned segment overlaps the closed privileged span [s, e]. */
function assertNoOverlap(
  segments: { startedAt: Date; endedAt: Date }[],
  s: number,
  e: number,
): void {
  for (const seg of segments) {
    const segS = seg.startedAt.getTime();
    const segE = seg.endedAt.getTime();
    // Overlap iff segS < e AND s < segE.
    expect(segS < e && s < segE).toBe(false);
  }
}

describe('recording-manifest deriver — THE INVARIANT (US2)', () => {
  it('NO privilege → the full captured span is one discoverable segment (non-weakening default)', () => {
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(captured(1000), []);
    expect(hasPrivilegedExclusion).toBe(false);
    expect(segments).toEqual([{ startedAt: new Date(0), endedAt: new Date(1000) }]);
  });

  it('a privileged interval [t0,t1] is NEVER present in any returned segment', () => {
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(
      captured(1000),
      [span(300, 600)],
    );
    expect(hasPrivilegedExclusion).toBe(true);
    expect(segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(300) },
      { startedAt: new Date(600), endedAt: new Date(1000) },
    ]);
    assertNoOverlap(segments, 300, 600);
  });

  it('OVERLAPPING spans merge then subtract as one exclusion', () => {
    const { segments } = deriveManifestSegments(captured(1000), [
      span(200, 500),
      span(400, 700), // overlaps the first
    ]);
    expect(segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(200) },
      { startedAt: new Date(700), endedAt: new Date(1000) },
    ]);
    assertNoOverlap(segments, 200, 700);
  });

  it('ADJACENT spans (end === next start) merge into one exclusion (no zero-width gap segment)', () => {
    const { segments } = deriveManifestSegments(captured(1000), [
      span(300, 500),
      span(500, 700), // adjacent
    ]);
    expect(segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(300) },
      { startedAt: new Date(700), endedAt: new Date(1000) },
    ]);
  });

  it('NESTED spans (one inside another) subtract as the outer exclusion', () => {
    const { segments } = deriveManifestSegments(captured(1000), [
      span(200, 800),
      span(400, 600), // fully inside
    ]);
    expect(segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(200) },
      { startedAt: new Date(800), endedAt: new Date(1000) },
    ]);
    assertNoOverlap(segments, 200, 800);
  });

  it('OUT-OF-ORDER spans are sorted before subtraction', () => {
    const { segments } = deriveManifestSegments(captured(1000), [
      span(700, 800),
      span(200, 300), // earlier, supplied second
    ]);
    expect(segments).toEqual([
      { startedAt: new Date(0), endedAt: new Date(200) },
      { startedAt: new Date(300), endedAt: new Date(700) },
      { startedAt: new Date(800), endedAt: new Date(1000) },
    ]);
  });

  it('FAIL-CLOSED: an OPEN span (endedAt null) excludes from its start to the recording END', () => {
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(
      captured(1000),
      [span(600, null)], // open at read time
    );
    expect(hasPrivilegedExclusion).toBe(true);
    // Only [0,600) is discoverable; the trailing privileged bytes never leak.
    expect(segments).toEqual([{ startedAt: new Date(0), endedAt: new Date(600) }]);
    assertNoOverlap(segments, 600, 1000);
  });

  it('an OPEN span starting at the recording start excludes the ENTIRE recording (no segments)', () => {
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(
      captured(1000),
      [span(0, null)],
    );
    expect(hasPrivilegedExclusion).toBe(true);
    expect(segments).toEqual([]);
  });

  it('a span extending PAST the captured end is clamped (never widens the manifest)', () => {
    const { segments } = deriveManifestSegments(captured(1000), [span(800, 5000)]);
    expect(segments).toEqual([{ startedAt: new Date(0), endedAt: new Date(800) }]);
  });

  it('a span entirely BEFORE/AFTER the captured window is ignored', () => {
    const { segments, hasPrivilegedExclusion } = deriveManifestSegments(
      captured(1000, 2000), // window [2000,3000]
      [span(0, 1000), span(4000, 5000)],
    );
    expect(hasPrivilegedExclusion).toBe(false);
    expect(segments).toEqual([{ startedAt: new Date(2000), endedAt: new Date(3000) }]);
  });

  it('an unfinalized recording (stoppedAt null) reads "now" as the captured end and fail-closes an open span', () => {
    const now = new Date(1000);
    const { segments } = deriveManifestSegments(
      { startedAt: new Date(0), stoppedAt: null },
      [span(600, null)],
      now,
    );
    expect(segments).toEqual([{ startedAt: new Date(0), endedAt: new Date(600) }]);
  });
});
