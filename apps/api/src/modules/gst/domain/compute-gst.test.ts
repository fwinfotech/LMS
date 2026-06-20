import { describe, expect, it } from 'vitest';

import { computeGst } from './compute-gst';

describe('computeGst (038, GST tax math)', () => {
  it('INV-1 SPLIT-SUM: intra-state splits into equal halves with sgst = tax − cgst (exact for odd tax)', () => {
    // exclusive ₹100.00 @ 18% → tax = 1800 paise (even)
    const even = computeGst({
      grandTotalCents: 10000,
      ratePpm: 180000,
      priceMode: 'exclusive',
      supplyType: 'intra_state',
    });
    expect(even.totalTaxCents).toBe(1800);
    expect(even.cgstCents).toBe(900);
    expect(even.sgstCents).toBe(900);
    expect(even.cgstCents + even.sgstCents).toBe(even.totalTaxCents);

    // exclusive ₹0.05 @ 18% → tax = round(5 * 0.18) = 1 paise (odd) → cgst 0, sgst 1
    const odd = computeGst({
      grandTotalCents: 5,
      ratePpm: 180000,
      priceMode: 'exclusive',
      supplyType: 'intra_state',
    });
    expect(odd.totalTaxCents).toBe(1);
    expect(odd.cgstCents).toBe(0);
    expect(odd.sgstCents).toBe(1);
    expect(odd.cgstCents + odd.sgstCents).toBe(odd.totalTaxCents); // exact
  });

  it('INV-1: intra-state CGST+SGST equals the IGST an inter-state line would charge (SC-002)', () => {
    const base = { grandTotalCents: 12345, ratePpm: 180000, priceMode: 'inclusive' as const };
    const intra = computeGst({ ...base, supplyType: 'intra_state' });
    const inter = computeGst({ ...base, supplyType: 'inter_state' });
    expect(intra.cgstCents + intra.sgstCents).toBe(inter.igstCents);
    expect(intra.totalTaxCents).toBe(inter.totalTaxCents);
  });

  it('inter-state charges a single IGST and no central/state split', () => {
    const r = computeGst({
      grandTotalCents: 11800,
      ratePpm: 180000,
      priceMode: 'inclusive',
      supplyType: 'inter_state',
    });
    expect(r.cgstCents).toBe(0);
    expect(r.sgstCents).toBe(0);
    expect(r.igstCents).toBe(r.totalTaxCents);
  });

  it('INV-2 NO-REPRICE: inclusive reversal keeps the buyer grand total unchanged', () => {
    // ₹118.00 inclusive @ 18% → taxable ₹100.00, tax ₹18.00
    const r = computeGst({
      grandTotalCents: 11800,
      ratePpm: 180000,
      priceMode: 'inclusive',
      supplyType: 'inter_state',
    });
    expect(r.taxableCents).toBe(10000);
    expect(r.totalTaxCents).toBe(1800);
    // taxable + tax reconstitutes exactly the original grand total (no double-charge)
    expect(r.taxableCents + r.totalTaxCents).toBe(11800);
  });

  it('inclusive reversal rounds the taxable base to paise and tax is the exact remainder', () => {
    // an amount that does not divide cleanly: ₹100.00 inclusive @ 18%
    const r = computeGst({
      grandTotalCents: 10000,
      ratePpm: 180000,
      priceMode: 'inclusive',
      supplyType: 'intra_state',
    });
    expect(r.taxableCents).toBe(Math.round((10000 * 1_000_000) / 1_180_000)); // 8475
    expect(r.taxableCents + r.totalTaxCents).toBe(10000); // grand total preserved
    expect(r.cgstCents + r.sgstCents).toBe(r.totalTaxCents);
  });

  it('zero rate / exempt yields zero tax and the full amount as taxable', () => {
    const r = computeGst({
      grandTotalCents: 5000,
      ratePpm: 0,
      priceMode: 'inclusive',
      supplyType: 'intra_state',
    });
    expect(r.totalTaxCents).toBe(0);
    expect(r.taxableCents).toBe(5000);
    expect(r.cgstCents).toBe(0);
    expect(r.sgstCents).toBe(0);
  });

  it("INV-9 BILL-OF-SUPPLY: supplyType 'none' produces zero tax and no split", () => {
    const r = computeGst({
      grandTotalCents: 5000,
      ratePpm: 180000,
      priceMode: 'inclusive',
      supplyType: 'none',
    });
    expect(r.totalTaxCents).toBe(0);
    expect(r.taxableCents).toBe(5000);
    expect(r.cgstCents + r.sgstCents + r.igstCents).toBe(0);
  });
});
