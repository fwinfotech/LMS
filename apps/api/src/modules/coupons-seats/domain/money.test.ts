import { describe, expect, it } from 'vitest';

import { applyDiscount, type DiscountSpec } from './money';

const percent = (bps: number): DiscountSpec => ({ kind: 'percent', percentBps: bps });
const fixed = (cents: number): DiscountSpec => ({ kind: 'fixed', amountCents: cents });

describe('041 applyDiscount (FR-004 — clamp-to-zero, never negative)', () => {
  it('percent: reduces the price by the basis-point fraction (15% of 200000 = 30000)', () => {
    const r = applyDiscount(200000, percent(1500));
    expect(r.discountCents).toBe(30000);
    expect(r.amountDueCents).toBe(170000);
  });

  it('percent: rounds the paise (33.33% of 100 = 33, half-up)', () => {
    expect(applyDiscount(100, percent(3333)).discountCents).toBe(33);
    // 12.345% of 1000 = 123.45 → 123
    expect(applyDiscount(1000, percent(1235)).discountCents).toBe(124); // 123.5 → 124 (round half up)
  });

  it('percent: 100% clamps the amount due to zero (free) and discount equals the price', () => {
    const r = applyDiscount(4999, percent(10000));
    expect(r.discountCents).toBe(4999);
    expect(r.amountDueCents).toBe(0);
  });

  it('fixed: reduces by the fixed amount', () => {
    const r = applyDiscount(5000, fixed(1500));
    expect(r.discountCents).toBe(1500);
    expect(r.amountDueCents).toBe(3500);
  });

  it('CLAMP: a fixed code exceeding the price makes the purchase free, never negative, never a credit', () => {
    const r = applyDiscount(3000, fixed(10000));
    expect(r.amountDueCents).toBe(0); // clamp-to-zero
    expect(r.discountCents).toBe(3000); // discount never exceeds the price (no credit)
    expect(r.amountDueCents).toBeGreaterThanOrEqual(0);
    expect(r.discountCents).toBeLessThanOrEqual(3000);
  });

  it('CLAMP: a fixed code equal to the price is exactly free', () => {
    const r = applyDiscount(2500, fixed(2500));
    expect(r.amountDueCents).toBe(0);
    expect(r.discountCents).toBe(2500);
  });

  it('a zero-price purchase stays zero (still a settle, not a credit)', () => {
    const r = applyDiscount(0, fixed(5000));
    expect(r.amountDueCents).toBe(0);
    expect(r.discountCents).toBe(0);
  });

  it('invariant: across many prices and discounts the amount due is in [0, price] and discount in [0, price]', () => {
    for (const price of [0, 1, 99, 100, 4999, 200000]) {
      for (const spec of [
        percent(0),
        percent(5000),
        percent(10000),
        fixed(0),
        fixed(price + 1000),
      ]) {
        const r = applyDiscount(price, spec);
        expect(r.amountDueCents).toBeGreaterThanOrEqual(0);
        expect(r.amountDueCents).toBeLessThanOrEqual(price);
        expect(r.discountCents).toBeGreaterThanOrEqual(0);
        expect(r.discountCents).toBeLessThanOrEqual(price);
        expect(r.amountDueCents + r.discountCents).toBe(price); // exact: duedue + discount === price
      }
    }
  });
});
