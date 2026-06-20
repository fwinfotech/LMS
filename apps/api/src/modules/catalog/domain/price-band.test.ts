import { describe, expect, it } from 'vitest';

import { DEFAULT_PRICE_BANDS, parsePriceBands } from '../catalog.config';
import { priceBandLabels, priceBandOf } from './price-band';

describe('047 priceBandOf — fixed INR buckets (FR-016, Clarification 3)', () => {
  it('maps default boundary values to the right band', () => {
    expect(priceBandOf(0)).toBe('Free');
    expect(priceBandOf(1)).toBe('Under ₹500');
    expect(priceBandOf(49_900)).toBe('Under ₹500'); // ₹499
    expect(priceBandOf(49_999)).toBe('Under ₹500');
    expect(priceBandOf(50_000)).toBe('₹500–₹1,999'); // ₹500
    expect(priceBandOf(199_999)).toBe('₹500–₹1,999');
    expect(priceBandOf(200_000)).toBe('₹2,000–₹4,999'); // ₹2,000
    expect(priceBandOf(499_999)).toBe('₹2,000–₹4,999');
    expect(priceBandOf(500_000)).toBe('₹5,000+'); // ₹5,000
    expect(priceBandOf(9_999_900)).toBe('₹5,000+');
  });

  it('is stable regardless of band array order and clamps negatives to Free', () => {
    const shuffled = [...DEFAULT_PRICE_BANDS].reverse();
    expect(priceBandOf(50_000, shuffled)).toBe('₹500–₹1,999');
    expect(priceBandOf(-5)).toBe('Free');
  });

  it('honors custom operator-configured boundaries', () => {
    const bands = parsePriceBands('100,1000'); // Free / Under ₹100 / ₹100–₹999 / ₹1,000+
    expect(priceBandLabels(bands)).toEqual(['Free', 'Under ₹100', '₹100–₹999', '₹1,000+']);
    expect(priceBandOf(0, bands)).toBe('Free');
    expect(priceBandOf(5_000, bands)).toBe('Under ₹100'); // ₹50
    expect(priceBandOf(10_000, bands)).toBe('₹100–₹999'); // ₹100
    expect(priceBandOf(100_000, bands)).toBe('₹1,000+'); // ₹1,000
  });

  it('falls back to defaults for empty / invalid custom boundaries', () => {
    expect(parsePriceBands('')).toEqual(DEFAULT_PRICE_BANDS);
    expect(parsePriceBands('  ')).toEqual(DEFAULT_PRICE_BANDS);
    expect(parsePriceBands('abc,-5,0')).toEqual(DEFAULT_PRICE_BANDS);
    expect(parsePriceBands(undefined)).toEqual(DEFAULT_PRICE_BANDS);
  });
});
