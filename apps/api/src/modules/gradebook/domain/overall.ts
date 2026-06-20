/**
 * OverallGrade value object (046, FR-014). The per-learner overall figure is an UNWEIGHTED earned-vs-
 * maximum points total over the learner's GRADED assessments only: `earned` = SUM(score), `outOf` =
 * SUM(max_score) over those same graded submissions, `percentage` = round(earned/outOf*100) (0 when
 * `outOf` is 0), and `provisional` carried through from the caller (true while any published assessment
 * for that learner is still ungraded). Pure — no I/O — so it is unit-tested and reused identically by the
 * grid, drill-down, and CSV export. This slice performs no weighted/category roll-up (see plan).
 */
export interface OverallGrade {
  readonly earned: number;
  readonly outOf: number;
  readonly percentage: number;
  readonly provisional: boolean;
}

export interface GradedPair {
  readonly score: number;
  readonly max: number;
}

/** Compose the unweighted overall figure from a learner's graded {score,max} pairs (FR-014). */
export const overall = (gradedPairs: readonly GradedPair[], provisional: boolean): OverallGrade => {
  const earned = gradedPairs.reduce((sum, p) => sum + p.score, 0);
  const outOf = gradedPairs.reduce((sum, p) => sum + p.max, 0);
  const percentage = outOf === 0 ? 0 : Math.round((earned / outOf) * 100);
  return { earned, outOf, percentage, provisional };
};
