/**
 * Pure discount value object (041, FR-004 — clamp-to-zero, never negative, never a credit/refund).
 *
 * All money is integer paise (no floats). A coupon is either `percent` (basis points, e.g. 1500 = 15%) or
 * `fixed` (an integer-paise amount). The discount is capped at the price so the amount due is
 * `max(0, price − discount)`: a fixed code exceeding the price makes the purchase FREE (0), and the
 * recorded discount can never exceed the original price — a code never pays the learner. No I/O, no clock.
 */

export interface DiscountSpec {
  readonly kind: 'percent' | 'fixed';
  readonly percentBps?: number | null;
  readonly amountCents?: number | null;
}

export interface DiscountResult {
  /** The integer-paise discount actually applied — always 0 <= discountCents <= priceCents. */
  readonly discountCents: number;
  /** The amount due after the discount — always 0 <= amountDueCents <= priceCents (clamp-to-zero). */
  readonly amountDueCents: number;
}

/**
 * Apply a coupon's value to a price (INV-COUPON-CLAMP / FR-004).
 *   - `fixed`   → discount = min(amountCents, price)
 *   - `percent` → discount = min(round(price * percentBps / 10000), price)
 *   - amountDue = max(0, price − discount); discountCents = price − amountDue (so it never exceeds price).
 * A negative or absent value contributes a 0 discount (defensive — validation rejects these upstream).
 */
export const applyDiscount = (priceCents: number, coupon: DiscountSpec): DiscountResult => {
  const price = Math.max(0, Math.trunc(priceCents));

  let raw: number;
  if (coupon.kind === 'fixed') {
    raw = Math.max(0, Math.trunc(coupon.amountCents ?? 0));
  } else {
    const bps = Math.max(0, Math.trunc(coupon.percentBps ?? 0));
    // Round half-up on the paise; the result is still capped at the price below.
    raw = Math.round((price * bps) / 10000);
  }

  // Cap the discount at the price so the amount due never goes negative and the recorded discount never
  // exceeds the original price (no credit, no refund, no payout — FR-004).
  const discountCents = Math.min(raw, price);
  const amountDueCents = price - discountCents; // === max(0, price − discount)
  return { discountCents, amountDueCents };
};
