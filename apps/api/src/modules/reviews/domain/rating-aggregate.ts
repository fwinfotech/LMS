/** Moderation/visibility state of a review (INV-4). Only a moderator transitions visible <-> hidden. */
export type ReviewState = 'visible' | 'hidden';

/** The 1..5 distribution of counting stars for a course. */
export type StarDistribution = Record<1 | 2 | 3 | 4 | 5, number>;

/**
 * Per-course rating summary derived from its *counting* reviews (read model — not persisted). The
 * `average` is suppressed to `null` until the count meets the org minimum (FR-017, INV-5), so a single
 * rating never defines a course and the search signal stays neutral (absent), not zero, below it.
 */
export interface CourseRatingAggregate {
  readonly average: number | null;
  readonly count: number;
  readonly distribution: StarDistribution;
}

/** The raw, already-tenant-scoped counting tally the read adapter supplies. */
export interface RatingTally {
  /** Number of counting reviews at each star value (1..5). Missing keys treated as 0. */
  readonly byStar: Partial<Record<1 | 2 | 3 | 4 | 5, number>>;
}

const emptyDistribution = (): StarDistribution => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });

/**
 * Pure aggregate computation (INV-5). Counts and distribution are always exposed; the average is the
 * mean of counting stars rounded to one decimal, or `null` when `count < minForAverage`.
 */
export const computeAggregate = (
  tally: RatingTally,
  minForAverage: number,
): CourseRatingAggregate => {
  const distribution = emptyDistribution();
  let count = 0;
  let weighted = 0;
  for (const star of [1, 2, 3, 4, 5] as const) {
    const n = tally.byStar[star] ?? 0;
    distribution[star] = n;
    count += n;
    weighted += n * star;
  }
  const average =
    count >= minForAverage && count > 0 ? Math.round((weighted / count) * 10) / 10 : null;
  return { average, count, distribution };
};
