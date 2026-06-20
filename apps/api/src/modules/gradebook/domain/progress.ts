/**
 * Pure progress transforms for the gradebook (046). `percentage` is byte-for-byte identical to 016's
 * `progress/domain/progress.ts` so a learner shown 100% here matches their own progress read (FR-010);
 * `bucketOf` assigns a course-progress percentage to one of the cohort-distribution buckets (FR-004).
 * No I/O — unit-tested independently and mirrored by the cohort SQL.
 */

/** PercentageScore (016): clamped 0..100; 0 when the course has no countable lessons. */
export const percentage = (completed: number, total: number): number =>
  total <= 0 ? 0 : Math.min(100, Math.round((completed / total) * 100));

/** Cohort-distribution buckets (FR-004). 0 is its own bucket; 100 (complete) is its own bucket. */
export const BUCKETS = ['0', '1-25', '26-50', '51-75', '76-99', '100'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Map a course-progress percentage (0..100) to its distribution bucket. */
export const bucketOf = (pct: number): Bucket => {
  if (pct <= 0) return '0';
  if (pct <= 25) return '1-25';
  if (pct <= 50) return '26-50';
  if (pct <= 75) return '51-75';
  if (pct < 100) return '76-99';
  return '100';
};

/** Empty bucket tally (every bucket present at zero) for a stable distribution shape. */
export const emptyDistribution = (): Record<Bucket, number> =>
  Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
