import { DEFAULT_PRICE_BANDS, type PriceBandSpec } from '../catalog.config';

/**
 * 047 — fixed, operator-configurable INR price bucketing (Clarification 3, FR-016). Pure: maps a price in
 * paise (minor units) to a stable band label. Bands are evaluated highest-bound-first; a price falls in the
 * band whose `minMinor` is the greatest bound it meets. `Free` is exactly 0. Stable across queries — this
 * is computed at index time, never from the current result set.
 */
export const priceBandOf = (
  priceMinor: number,
  bands: readonly PriceBandSpec[] = DEFAULT_PRICE_BANDS,
): string => {
  const price = Math.max(0, Math.trunc(priceMinor));
  // Defensive: ascending order is the contract; sort a copy so callers can pass any order.
  const ascending = [...bands].sort((a, b) => a.minMinor - b.minMinor);
  let match = ascending[0]?.label ?? 'Free';
  for (const band of ascending) {
    if (price >= band.minMinor) match = band.label;
  }
  return match;
};

/** The set of band labels in display order (for facet option ordering / validation). */
export const priceBandLabels = (
  bands: readonly PriceBandSpec[] = DEFAULT_PRICE_BANDS,
): readonly string[] => [...bands].sort((a, b) => a.minMinor - b.minMinor).map((b) => b.label);
