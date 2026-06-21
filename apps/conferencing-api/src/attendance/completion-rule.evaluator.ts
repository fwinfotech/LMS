/**
 * T029 — the pure completion-rule evaluator (US2; FR-010/FR-013, SC-004). Maps a
 * participant's segment-sum credited duration + the session's effective length + the
 * rule to a verdict, server-side and reproducibly (same inputs → same verdict; a client
 * can never assert PRESENT). Kept pure so the threshold/boundary/combination semantics
 * are unit-testable in isolation.
 *
 * Verdict rules:
 *  - PRESENT  when credited > 0 AND every configured minimum is met (inclusive boundary):
 *               credited ≥ minMinutes·60  AND  credited ≥ minPercent% · effectiveLength.
 *  - PARTIAL  when credited > 0 but a configured minimum is NOT met.
 *  - ABSENT   when credited == 0 (a no-show; no positive minimum can ever be met).
 *
 * Combination semantics (documented, deterministic): ALL configured minima must be met
 * (logical AND). The SAFE DEFAULT (no minMinutes and no minPercent) is "present if any
 * presence" — any credited > 0 ⇒ PRESENT.
 */

export type AttendanceVerdictValue = 'PRESENT' | 'PARTIAL' | 'ABSENT';

export interface CompletionRule {
  /** Minimum credited minutes (inclusive); undefined/null = not configured. */
  minMinutes?: number | null;
  /** Minimum percentage of the effective length (inclusive); undefined/null = not configured. */
  minPercent?: number | null;
}

export function evaluateVerdict(
  creditedDurationSec: number,
  effectiveLengthSec: number,
  rule: CompletionRule,
): AttendanceVerdictValue {
  if (creditedDurationSec <= 0) return 'ABSENT';

  const hasMinMinutes = typeof rule.minMinutes === 'number' && rule.minMinutes > 0;
  const hasMinPercent = typeof rule.minPercent === 'number' && rule.minPercent > 0;

  // Safe default: no rule configured ⇒ present if any presence (credited > 0 here).
  if (!hasMinMinutes && !hasMinPercent) return 'PRESENT';

  let meetsAll = true;

  if (hasMinMinutes) {
    const requiredSec = (rule.minMinutes as number) * 60;
    if (creditedDurationSec < requiredSec) meetsAll = false;
  }

  if (hasMinPercent) {
    // A percentage rule needs a positive effective length; if the session has no
    // measurable length (0), fall back to "any presence satisfies the percentage" so the
    // verdict stays deterministic for an instant/atypical session (R2/FR-013).
    if (effectiveLengthSec > 0) {
      const requiredSec = (effectiveLengthSec * (rule.minPercent as number)) / 100;
      if (creditedDurationSec < requiredSec) meetsAll = false;
    }
  }

  return meetsAll ? 'PRESENT' : 'PARTIAL';
}
