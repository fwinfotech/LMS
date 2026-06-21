/**
 * T015 — small-cohort suppression engine (feature 018, research R5, FR-011..FR-014).
 *
 * A pure, deterministic policy applied SERVER-SIDE at computation time so a suppressed value is
 * NEVER produced or serialized (FR-012/SC-007). Rules:
 *  - a suppressible aggregate whose distinct-individual `cohortSize` is `< k` is suppressed
 *    (the resolved value is replaced by a `{ suppressed: true }` sentinel — no number);
 *  - inclusive boundary: cohort `>= k` is shown, `< k` is suppressed (single documented rule);
 *  - default-deny: an unknown/ambiguous cohort (null/undefined) on a suppressible metric is
 *    suppressed (FR-012);
 *  - non-suppressible metrics (org totals like meeting/recording counts — the org is the cohort)
 *    are always shown;
 *  - anti-differencing residual rule: when a parent total is shown and exactly one small child
 *    sibling is suppressed, the complementary sibling(s) whose disclosure would reconstruct the
 *    suppressed value are ALSO suppressed (FR-013/US6-AS5) — applied by {@link suppressResiduals}.
 */

/** One value the suppression engine evaluates: either a number with a cohort, or already absent. */
export interface SuppressionInput {
  /** The resolved scalar to show (null = nothing computed → nothing to show). */
  readonly value: number | null;
  /** Whether this metric is per-individual-derivable (subject to suppression). */
  readonly suppressible: boolean;
  /** Distinct individuals contributing; `null`/`undefined` = unknown (default-deny). */
  readonly cohortSize: number | null | undefined;
}

/** The result of applying suppression to one value: a number to show, or the suppressed sentinel. */
export type SuppressionResult =
  | { readonly suppressed: true }
  | { readonly suppressed: false; readonly value: number | null };

/**
 * Apply the small-cohort rule to a single value. Returns the suppressed sentinel (no number) or
 * the value to show. `k` is the platform threshold (`ANALYTICS_MIN_COHORT_SIZE`, default 5).
 */
export function applySuppression(input: SuppressionInput, k: number): SuppressionResult {
  if (!input.suppressible) {
    return { suppressed: false, value: input.value };
  }
  // Default-deny: an unknown cohort on a suppressible metric is suppressed.
  if (input.cohortSize === null || input.cohortSize === undefined) {
    return { suppressed: true };
  }
  // Inclusive boundary: cohort < k → suppress; cohort >= k → show.
  if (input.cohortSize < k) {
    return { suppressed: true };
  }
  return { suppressed: false, value: input.value };
}

/** A child sub-cohort point for the anti-differencing residual rule. */
export interface ResidualChild {
  readonly dimensionKey: string;
  readonly result: SuppressionResult;
}

/**
 * Anti-differencing (FR-013/US6-AS5): given a shown parent total and its child sub-cohorts, if
 * exactly one child is suppressed (because it is small), the parent − shown-children residual
 * would reconstruct that child. Suppress one additional shown child (the largest, to minimise
 * information loss) so the residual can no longer isolate the small cohort. Returns the children
 * with any forced extra suppression applied. Pure; does not mutate the inputs.
 *
 * Only triggers when the parent total is shown (a hidden parent leaks nothing) and exactly one
 * child is suppressed (with 0 the residual is fully determined and safe; with ≥2 suppressed the
 * residual already cannot isolate any single one).
 */
export function suppressResiduals(
  parentShown: boolean,
  children: readonly ResidualChild[],
): ResidualChild[] {
  const result = children.map((c) => ({ ...c }));
  if (!parentShown) return result;

  const suppressedCount = result.filter((c) => c.result.suppressed).length;
  if (suppressedCount !== 1) return result;

  // Find the largest shown child to suppress as the complementary residual.
  let largestIdx = -1;
  let largestValue = -Infinity;
  for (let i = 0; i < result.length; i += 1) {
    const r = result[i];
    if (r === undefined || r.result.suppressed) continue;
    const v = r.result.value;
    if (v !== null && v > largestValue) {
      largestValue = v;
      largestIdx = i;
    }
  }
  if (largestIdx >= 0) {
    const target = result[largestIdx];
    if (target !== undefined) {
      target.result = { suppressed: true };
    }
  }
  return result;
}
