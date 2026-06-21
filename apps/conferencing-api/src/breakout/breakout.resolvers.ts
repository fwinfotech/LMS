/**
 * T051/T057 — side-effect-free breakout resolvers (no HTTP, no DB, no SFU/socket).
 * Pinned by pure unit tests. The even-distribution rule (US5) and the timer
 * computations + sweeper claim predicates (US6) live here so they can be exercised
 * deterministically.
 */

/** One placement: a participant id mapped to a target room id. */
export interface Placement {
  participantId: string;
  roomId: string;
}

/**
 * Even (round-robin) distribution of participants across rooms (FR-010). Balanced —
 * room sizes differ by at most 1. More rooms than participants leaves some rooms
 * empty (no error). Zero participants → empty. Deterministic given a stable input
 * order. The assignment is by index modulo the room count.
 */
export function computeEvenDistribution(
  participantIds: readonly string[],
  roomIds: readonly string[],
): Placement[] {
  if (roomIds.length === 0) return [];
  const placements: Placement[] = [];
  for (let i = 0; i < participantIds.length; i += 1) {
    const participantId = participantIds[i];
    const roomId = roomIds[i % roomIds.length];
    if (participantId === undefined || roomId === undefined) continue;
    placements.push({ participantId, roomId });
  }
  return placements;
}

/** The absolute timer instants computed from a duration (R4). */
export interface TimerInstants {
  timerEndsAt: Date;
  /** When to surface the closing warning; clamped to >= now. */
  closingWarningAt: Date;
}

/**
 * Compute the timer instants: timerEndsAt = now + durationSec; closingWarningAt =
 * timerEndsAt - closingWarningSec, clamped to >= now (never in the past).
 */
export function computeTimerInstants(
  durationSec: number,
  now: Date,
  closingWarningSec: number,
): TimerInstants {
  const timerEndsAt = new Date(now.getTime() + durationSec * 1000);
  const rawWarning = new Date(timerEndsAt.getTime() - closingWarningSec * 1000);
  const closingWarningAt = rawWarning.getTime() < now.getTime() ? now : rawWarning;
  return { timerEndsAt, closingWarningAt };
}

/** Server-computed remaining seconds (>= 0; the server is the truth). */
export function computeRemainingSec(timerEndsAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((timerEndsAt.getTime() - now.getTime()) / 1000));
}

/** A session is WARN-due iff OPEN AND closingWarningAt <= now AND warningEmittedAt IS NULL. */
export function isWarnDue(
  session: {
    status: 'OPEN' | 'CLOSED';
    closingWarningAt: Date | null;
    warningEmittedAt: Date | null;
  },
  now: Date,
): boolean {
  return (
    session.status === 'OPEN' &&
    session.closingWarningAt !== null &&
    session.warningEmittedAt === null &&
    session.closingWarningAt.getTime() <= now.getTime()
  );
}

/** A session is RETURN-due iff OPEN AND timerEndsAt <= now (a missed tick is still claimed). */
export function isReturnDue(
  session: { status: 'OPEN' | 'CLOSED'; timerEndsAt: Date | null },
  now: Date,
): boolean {
  return (
    session.status === 'OPEN' &&
    session.timerEndsAt !== null &&
    session.timerEndsAt.getTime() <= now.getTime()
  );
}

/**
 * Recompute the timer columns for an EXTEND (R4): timerEndsAt moves later by
 * extendBySec; the warning re-arms (warningEmittedAt cleared) when the new warning
 * instant is in the future.
 */
export interface ExtendResult {
  timerEndsAt: Date;
  closingWarningAt: Date;
  /** True ⇒ clear warningEmittedAt (re-arm); false ⇒ leave it. */
  rearmWarning: boolean;
}

export function computeExtend(
  currentEndsAt: Date,
  extendBySec: number,
  now: Date,
  closingWarningSec: number,
): ExtendResult {
  const timerEndsAt = new Date(currentEndsAt.getTime() + extendBySec * 1000);
  const rawWarning = new Date(timerEndsAt.getTime() - closingWarningSec * 1000);
  const closingWarningAt = rawWarning.getTime() < now.getTime() ? now : rawWarning;
  const rearmWarning = closingWarningAt.getTime() > now.getTime();
  return { timerEndsAt, closingWarningAt, rearmWarning };
}
