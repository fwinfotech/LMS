/**
 * T039 — the participation score (US4/FR-018): a pure, bounded (0..100), NON-CONTENT
 * engagement measure for class-style sessions, derived only from already-available
 * presence signals and surfaced WITH its inputs so it is explainable, never a black box.
 * It never inspects chat bodies, audio, or video (data-minimization).
 *
 * Inputs (all derived from presence facts):
 *  - proportionPresent: credited duration / effective length (0..1), the dominant term;
 *  - continuity: 1 for a single uninterrupted segment, decaying with more segments
 *                (reconnects) — a participant who stayed connected scores higher than one
 *                who dropped repeatedly for the same total time;
 *  - joinedBreakout: a small bonus for participating in a breakout (engagement signal).
 *
 * The formula is seeded/fixed here; the inputs are returned so the score is auditable.
 */

export interface ParticipationScoreInputs {
  proportionPresent: number; // 0..1
  continuity: number; // 0..1
  joinedBreakout: boolean;
}

export interface ParticipationScoreResult {
  score: number; // 0..100, bounded
  inputs: ParticipationScoreInputs;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function computeParticipationScore(input: {
  creditedDurationSec: number;
  effectiveLengthSec: number;
  segmentCount: number;
  breakoutDurationSec: number;
}): ParticipationScoreResult {
  const proportionPresent =
    input.effectiveLengthSec > 0
      ? clamp01(input.creditedDurationSec / input.effectiveLengthSec)
      : input.creditedDurationSec > 0
        ? 1
        : 0;

  // Continuity: 1 segment = 1.0; each extra segment reduces it (a reconnect penalty),
  // floored at 0. A no-show (0 segments) has no continuity.
  const continuity =
    input.segmentCount <= 0
      ? 0
      : clamp01(1 - (input.segmentCount - 1) * 0.15);

  const joinedBreakout = input.breakoutDurationSec > 0;

  // Weighted blend: presence dominates (0.75), continuity (0.20), breakout bonus (0.05).
  const raw =
    proportionPresent * 0.75 +
    continuity * 0.2 +
    (joinedBreakout ? 1 : 0) * 0.05;

  const score = Math.round(clamp01(raw) * 100);

  return {
    score,
    inputs: {
      proportionPresent: Math.round(proportionPresent * 100) / 100,
      continuity: Math.round(continuity * 100) / 100,
      joinedBreakout,
    },
  };
}
