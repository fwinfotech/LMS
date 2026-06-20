/**
 * Feature 037 (T013) — the PURE cohort-completion-rule evaluator (US4/FR-004). Maps a learner's
 * attended-session count + the cohort's total session count + the rule to a PASSED|FAILED
 * outcome, server-side and reproducibly (same inputs → same outcome; a client can never assert
 * PASSED). Kept pure so the threshold/boundary/combination semantics are unit-testable in
 * isolation, the 013 evaluateVerdict precedent.
 *
 * Rule semantics (a cohort run is COMPLETED across its sessions):
 *  - PASSED  when EVERY configured minimum is met (inclusive boundary):
 *              sessionsAttended ≥ minSessionsAttended AND
 *              attendancePercent ≥ minAttendancePercent.
 *  - FAILED  otherwise.
 *
 * Combination semantics (documented, deterministic): ALL configured minima must be met
 * (logical AND). The SAFE DEFAULT (no minSessionsAttended and no minAttendancePercent) is
 * "every session attended" — PASSED iff sessionsAttended === sessionsTotal AND sessionsTotal > 0.
 * A cohort with ZERO sessions can never be PASSED (no attendance evidence exists).
 */

export type CompletionOutcomeValue = 'PASSED' | 'FAILED';

export interface CohortCompletionRule {
  /** Minimum sessions attended (inclusive); undefined/null = not configured. */
  minSessionsAttended?: number | null;
  /** Minimum percentage of the cohort's sessions attended (inclusive); undefined/null = not configured. */
  minAttendancePercent?: number | null;
}

export interface CompletionEvaluation {
  outcome: CompletionOutcomeValue;
  sessionsTotal: number;
  sessionsAttended: number;
  /** Whole-percent of sessions attended (0 when the cohort has no sessions). */
  attendancePercent: number;
}

export function evaluateCompletion(
  sessionsTotal: number,
  sessionsAttended: number,
  rule: CohortCompletionRule,
): CompletionEvaluation {
  const total = Math.max(0, Math.trunc(sessionsTotal));
  const attended = Math.max(0, Math.min(total, Math.trunc(sessionsAttended)));
  const attendancePercent =
    total > 0 ? Math.round((attended / total) * 100) : 0;

  const outcome = evaluateOutcome(total, attended, attendancePercent, rule);
  return { outcome, sessionsTotal: total, sessionsAttended: attended, attendancePercent };
}

function evaluateOutcome(
  total: number,
  attended: number,
  attendancePercent: number,
  rule: CohortCompletionRule,
): CompletionOutcomeValue {
  // No evidence can ever support a PASS.
  if (total <= 0) return 'FAILED';

  const hasMinSessions =
    typeof rule.minSessionsAttended === 'number' && rule.minSessionsAttended > 0;
  const hasMinPercent =
    typeof rule.minAttendancePercent === 'number' && rule.minAttendancePercent > 0;

  // SAFE DEFAULT: no rule configured ⇒ "every session attended".
  if (!hasMinSessions && !hasMinPercent) {
    return attended >= total ? 'PASSED' : 'FAILED';
  }

  let meetsAll = true;

  if (hasMinSessions) {
    if (attended < (rule.minSessionsAttended as number)) meetsAll = false;
  }

  if (hasMinPercent) {
    if (attendancePercent < (rule.minAttendancePercent as number)) meetsAll = false;
  }

  return meetsAll ? 'PASSED' : 'FAILED';
}
