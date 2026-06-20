/**
 * 047 — pure ranking policy (Clarification 2, FR-007/008). Textual relevance dominates; the course rating
 * contributes only a BOUNDED boost — at most `cap` fraction of the textual relevance score — applied as a
 * tie-breaker among comparable textual matches. A low-rated exact-title match therefore always outranks a
 * high-rated weak match, and an unrated course is treated as neutral (zero boost), never penalised.
 *
 * The final score is `relevance * (1 + boost)` where `boost ∈ [0, cap]`, so the boost can only lift a
 * score within `cap` of itself — never across a materially stronger textual match whose base relevance is
 * already more than `cap` higher.
 */

/** Default cap (≈12% of relevance) — mirrors SEARCH_RATING_BOOST_CAP. */
export const DEFAULT_RATING_BOOST_CAP = 0.12;

const RATING_MAX = 5;

/**
 * The bounded rating boost in [0, cap]. `ratingAvg` null (unrated / below the org minimum) → 0 (no penalty,
 * FR-008). Otherwise the average is normalised to [0,1] over the 1..5 star scale and scaled by `cap`. A
 * single 5-star rating yields the same boost as a hundred 5-star ratings — popularity is bounded by `cap`,
 * not by volume, so it can never dominate textual relevance.
 */
export const boundedRatingBoost = (
  ratingAvg: number | null,
  ratingCount: number,
  cap: number = DEFAULT_RATING_BOOST_CAP,
): number => {
  const safeCap = Math.max(0, cap);
  if (ratingAvg === null || ratingCount <= 0) return 0;
  const clamped = Math.min(RATING_MAX, Math.max(0, ratingAvg));
  const normalised = clamped / RATING_MAX; // [0,1]
  return safeCap * normalised;
};

/**
 * Blend textual relevance with the bounded rating boost into the final ranking score. Monotonic in
 * relevance: for any two courses A, B with relevance_A > relevance_B * (1 + cap), A always outranks B
 * regardless of ratings (the invariant a low-rated exact match outranks a high-rated weak match relies on).
 */
export const blendedScore = (
  relevance: number,
  ratingAvg: number | null,
  ratingCount: number,
  cap: number = DEFAULT_RATING_BOOST_CAP,
): number => relevance * (1 + boundedRatingBoost(ratingAvg, ratingCount, cap));

/** A ranked candidate prior to ordering — relevance + rating signal + deterministic tie-breakers. */
export interface RankCandidate {
  readonly courseId: string;
  readonly relevance: number;
  readonly ratingAvg: number | null;
  readonly ratingCount: number;
  /** epoch ms; recency tie-breaker. */
  readonly publishedAt: number;
}

/**
 * The deterministic comparator: blended score desc → publishedAt desc → courseId asc. Total order on
 * courseId guarantees stable paging (FR-015, INV-6) — pages never skip or duplicate.
 */
export const rankComparator =
  (cap: number = DEFAULT_RATING_BOOST_CAP) =>
  (a: RankCandidate, b: RankCandidate): number => {
    const sa = blendedScore(a.relevance, a.ratingAvg, a.ratingCount, cap);
    const sb = blendedScore(b.relevance, b.ratingAvg, b.ratingCount, cap);
    if (sb !== sa) return sb - sa;
    if (b.publishedAt !== a.publishedAt) return b.publishedAt - a.publishedAt;
    return a.courseId < b.courseId ? -1 : a.courseId > b.courseId ? 1 : 0;
  };
