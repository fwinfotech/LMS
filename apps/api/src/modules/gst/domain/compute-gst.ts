import type { PriceMode, SupplyType } from '../gst.defaults';

export interface GstComputationInput {
  /** The line total billed to the buyer, in integer paise. */
  readonly grandTotalCents: number;
  /** GST rate in parts-per-million (18% → 180000). */
  readonly ratePpm: number;
  readonly priceMode: PriceMode;
  /** intra_state → CGST+SGST split; inter_state → IGST; none → zero tax (bill of supply). */
  readonly supplyType: SupplyType;
}

export interface GstComputationResult {
  readonly taxableCents: number;
  readonly cgstCents: number;
  readonly sgstCents: number;
  readonly igstCents: number;
  readonly totalTaxCents: number;
}

const PPM = 1_000_000;

/**
 * Pure GST computation in integer paise (038, FR-001/002/007). All math is integer so the split-sum and
 * inclusive-reversal invariants are exact and float-drift-free (SC-002/003).
 *
 * - Inclusive: `taxable = round(grandTotal / (1 + rate))`, `tax = grandTotal − taxable` → the buyer's
 *   total is unchanged (INV-2 NO-REPRICE).
 * - Exclusive: `taxable = grandTotal`, `tax = round(taxable * rate)`.
 * - Intra-state: `cgst = floor(tax/2)`, `sgst = tax − cgst` (exact even for odd tax — INV-1 SPLIT-SUM).
 * - Inter-state: `igst = tax`. The two methods yield an identical total tax (FR-002).
 * - `supplyType='none'` (bill of supply / unregistered seller): zero tax, `taxable = grandTotal` (INV-9).
 */
export const computeGst = (input: GstComputationInput): GstComputationResult => {
  const { grandTotalCents, ratePpm, priceMode, supplyType } = input;

  if (supplyType === 'none' || ratePpm === 0) {
    return {
      taxableCents: grandTotalCents,
      cgstCents: 0,
      sgstCents: 0,
      igstCents: 0,
      totalTaxCents: 0,
    };
  }

  let taxableCents: number;
  let totalTaxCents: number;
  if (priceMode === 'inclusive') {
    // taxable = round(grandTotal * PPM / (PPM + ratePpm)); tax is the remainder (exact, no double-charge).
    taxableCents = Math.round((grandTotalCents * PPM) / (PPM + ratePpm));
    totalTaxCents = grandTotalCents - taxableCents;
  } else {
    taxableCents = grandTotalCents;
    totalTaxCents = Math.round((taxableCents * ratePpm) / PPM);
  }

  if (supplyType === 'intra_state') {
    const cgstCents = Math.floor(totalTaxCents / 2);
    const sgstCents = totalTaxCents - cgstCents; // exact for odd tax (INV-1)
    return { taxableCents, cgstCents, sgstCents, igstCents: 0, totalTaxCents };
  }

  // inter_state
  return { taxableCents, cgstCents: 0, sgstCents: 0, igstCents: totalTaxCents, totalTaxCents };
};
