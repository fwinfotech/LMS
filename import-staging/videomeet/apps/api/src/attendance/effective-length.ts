/**
 * T030 — the effective-session-length basis + late/early characterization (US2; FR-007/
 * FR-013, R2). The percentage completion rule is computed against a WELL-DEFINED
 * effective length so the verdict is deterministic even for atypical sessions (instant /
 * over-run / very short):
 *
 *  - basis ACTUAL    when the session has a measurable actual span (startedAt → endedAt);
 *  - basis SCHEDULED  otherwise (the meeting/occurrence scheduled duration).
 *
 * Late-join / early-leave are descriptive flags (they do NOT change the verdict — the
 * completion rule governs that): lateJoin when the participant's first presence is more
 * than the grace past the effective start; earlyLeave when their last presence is more
 * than the margin before the effective end.
 */

export interface EffectiveLength {
  effectiveLengthSec: number;
  effectiveLengthBasis: 'ACTUAL' | 'SCHEDULED';
  /** The effective session start instant (for late-join), or null when unknown. */
  startAtMs: number | null;
  /** The effective session end instant (for early-leave), or null when unknown. */
  endAtMs: number | null;
}

export function computeEffectiveLength(input: {
  sessionStartedAt: Date | null;
  sessionEndedAt: Date | null;
  scheduledDurationMinutes: number;
  scheduledStartAt: Date | null;
}): EffectiveLength {
  const scheduledSec = Math.max(0, Math.round(input.scheduledDurationMinutes * 60));

  if (input.sessionStartedAt !== null && input.sessionEndedAt !== null) {
    const actualSec = Math.max(
      0,
      Math.round(
        (input.sessionEndedAt.getTime() - input.sessionStartedAt.getTime()) / 1000,
      ),
    );
    if (actualSec > 0) {
      return {
        effectiveLengthSec: actualSec,
        effectiveLengthBasis: 'ACTUAL',
        startAtMs: input.sessionStartedAt.getTime(),
        endAtMs: input.sessionEndedAt.getTime(),
      };
    }
  }

  // SCHEDULED basis: prefer the scheduled start, else the live session start, for late/early.
  const startAtMs =
    input.scheduledStartAt?.getTime() ?? input.sessionStartedAt?.getTime() ?? null;
  const endAtMs =
    startAtMs !== null ? startAtMs + scheduledSec * 1000 : input.sessionEndedAt?.getTime() ?? null;
  return {
    effectiveLengthSec: scheduledSec,
    effectiveLengthBasis: 'SCHEDULED',
    startAtMs,
    endAtMs,
  };
}

export function characterizeLateEarly(input: {
  firstJoinAtMs: number | null;
  lastLeaveAtMs: number | null;
  effective: EffectiveLength;
  lateJoinGraceSec: number;
  earlyLeaveMarginSec: number;
}): { lateJoin: boolean; earlyLeave: boolean } {
  let lateJoin = false;
  let earlyLeave = false;

  if (
    input.firstJoinAtMs !== null &&
    input.effective.startAtMs !== null &&
    input.firstJoinAtMs > input.effective.startAtMs + input.lateJoinGraceSec * 1000
  ) {
    lateJoin = true;
  }

  if (
    input.lastLeaveAtMs !== null &&
    input.effective.endAtMs !== null &&
    input.lastLeaveAtMs < input.effective.endAtMs - input.earlyLeaveMarginSec * 1000
  ) {
    earlyLeave = true;
  }

  return { lateJoin, earlyLeave };
}
