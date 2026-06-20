import type { CouponRecord } from './ports';

/**
 * Pure coupon-eligibility predicates (041, FR-002/003). No I/O. Each returns a typed reason string (or
 * null when the coupon is usable on that axis) so the application can throw the matching typed error and
 * leave the amount unchanged on any refusal (SC-005). Caps are enforced atomically at settlement under a
 * row lock — these predicates are the cheap pre-checks at apply time.
 */
export type CouponRefusal =
  | 'coupon_expired'
  | 'coupon_out_of_scope'
  | 'coupon_redemption_exhausted'
  | 'coupon_per_learner_cap_reached';

/** True when the coupon has passed its expiry at `now` (an absent expiry never expires). */
export const isExpired = (coupon: Pick<CouponRecord, 'expiresAt'>, now: Date): boolean =>
  coupon.expiresAt !== null && coupon.expiresAt.getTime() <= now.getTime();

/** True when the coupon's total-redemption cap is reached (an absent cap is unlimited). */
export const isExhausted = (
  coupon: Pick<CouponRecord, 'maxRedemptions' | 'redeemedCount'>,
): boolean => coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions;

/** True when the learner has reached the per-learner cap (an absent cap is unlimited). */
export const isPerLearnerCapReached = (
  coupon: Pick<CouponRecord, 'maxPerLearner'>,
  learnerRedemptions: number,
): boolean => coupon.maxPerLearner !== null && learnerRedemptions >= coupon.maxPerLearner;

/**
 * True when the coupon's scope covers a purchase of `courseId` whose category is `categoryId`.
 *   - scope 'any'      → always in scope
 *   - scope 'course'   → the coupon's courseId must equal the purchase course
 *   - scope 'category' → the purchase course's category must equal the coupon's categoryId
 */
export const isInScope = (
  coupon: Pick<CouponRecord, 'scope' | 'courseId' | 'categoryId'>,
  courseId: string,
  categoryId: string | null,
): boolean => {
  if (coupon.scope === 'any') return true;
  if (coupon.scope === 'course') return coupon.courseId === courseId;
  // category
  return coupon.categoryId !== null && categoryId !== null && coupon.categoryId === categoryId;
};

/** Available seats in a pool — computed, never stored, never negative (INV-SEAT-RECONCILE). */
export const availableSeats = (pool: { totalSeats: number; assignedSeats: number }): number =>
  Math.max(0, pool.totalSeats - pool.assignedSeats);
