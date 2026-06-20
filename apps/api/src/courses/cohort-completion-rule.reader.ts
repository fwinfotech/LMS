import { z } from '@repo/shared';
import type { CohortCompletionRule } from './cohort-completion-rule.evaluator.js';

/**
 * Feature 037 (T014) — resolves the cohort-completion rule for a finalize run (US4/FR-004). The
 * rule VALUE is sourced from the cohort's own completionRule snapshot (COHORT_TEMPLATE), else the
 * course's completionRule (COURSE_RULE), else the SAFE_DEFAULT_ALL_SESSIONS ("every session
 * attended"). The EVALUATION is owned by the pure evaluator (Article X). Both snapshots are
 * stored Json (an external/serialized payload), so they are parsed with Zod (Article XVII) — a
 * malformed/absent snapshot falls back to the next precedence level, never throws. Pure (no I/O):
 * the caller (cohort-completion.service) reads the cohort + course rows and passes the snapshots.
 */

const CompletionRuleSchema = z
  .object({
    minSessionsAttended: z.number().int().min(0).optional(),
    minAttendancePercent: z.number().int().min(0).max(100).optional(),
  })
  .strict()
  .partial();

export type CohortRuleSource =
  | 'COHORT_TEMPLATE'
  | 'COURSE_RULE'
  | 'SAFE_DEFAULT_ALL_SESSIONS';

export interface ResolvedCohortCompletionRule {
  rule: CohortCompletionRule;
  appliedRuleSource: CohortRuleSource;
}

/** Resolve the rule by precedence COHORT_TEMPLATE → COURSE_RULE → SAFE_DEFAULT_ALL_SESSIONS. */
export function resolveCohortCompletionRule(input: {
  cohortRule: unknown;
  courseRule: unknown;
}): ResolvedCohortCompletionRule {
  const cohort = parseSnapshot(input.cohortRule);
  if (cohort !== null) {
    return { rule: cohort, appliedRuleSource: 'COHORT_TEMPLATE' };
  }
  const course = parseSnapshot(input.courseRule);
  if (course !== null) {
    return { rule: course, appliedRuleSource: 'COURSE_RULE' };
  }
  // SAFE_DEFAULT_ALL_SESSIONS — empty rule ⇒ the evaluator requires every session attended.
  return { rule: {}, appliedRuleSource: 'SAFE_DEFAULT_ALL_SESSIONS' };
}

/** Extract a configured completion rule from a snapshot, or null when absent/empty/malformed. */
function parseSnapshot(snapshot: unknown): CohortCompletionRule | null {
  if (snapshot === null || snapshot === undefined || typeof snapshot !== 'object') {
    return null;
  }
  const parsed = CompletionRuleSchema.safeParse(snapshot);
  if (!parsed.success) return null;
  const minSessions =
    typeof parsed.data.minSessionsAttended === 'number'
      ? parsed.data.minSessionsAttended
      : 0;
  const minPercent =
    typeof parsed.data.minAttendancePercent === 'number'
      ? parsed.data.minAttendancePercent
      : 0;
  const hasSessions = minSessions > 0;
  const hasPercent = minPercent > 0;
  if (!hasSessions && !hasPercent) return null;
  return {
    ...(hasSessions ? { minSessionsAttended: minSessions } : {}),
    ...(hasPercent ? { minAttendancePercent: minPercent } : {}),
  };
}
