import { Injectable } from '@nestjs/common';

/**
 * Feature 024 (T004) — the PURE, dependency-free GST tax calculator. @Injectable but
 * holds NO state and injects NOTHING (it is a non-request-scoped singleton, safe to call
 * from the sweeper/webhook outside any HTTP request). Given line amounts (minor units) +
 * isInterState + the GST rate it computes the per-line CGST/SGST/IGST split:
 *
 *   - intra-state (supplierState === placeOfSupplyState): the rate splits into CGST + SGST,
 *     each = rate/2. Round EACH line's CGST and SGST independently.
 *   - inter-state (supplierState !== placeOfSupplyState): the full rate is IGST. Round EACH
 *     line's IGST.
 *
 * TAX-TOTALS-RECONCILE: each line's tax is rounded, then the invoice totals are the SUM of
 * the per-line tax — the invoice total is NEVER rounded independently (that would drift from
 * the line sum). All money is integer minor units (paise); no floats stored, no fractional
 * paise persisted.
 */

/** One input line for the split. */
export interface TaxLineInput {
  /** The taxable amount of this line, in minor units (quantity * unitPrice). */
  amountMinor: number;
}

/** The computed per-line split (minor units). */
export interface LineTaxResult {
  taxRatePercent: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  /** cgst + sgst + igst (this line's total tax). */
  taxMinor: number;
}

/** The whole-invoice split = the SUM of the per-line splits (round-then-sum). */
export interface TaxSplitResult {
  lines: LineTaxResult[];
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  /** cgst + sgst + igst (the invoice tax). */
  taxAmountMinor: number;
  taxRatePercent: number;
  isInterState: boolean;
}

@Injectable()
export class InvoiceTaxCalculator {
  /**
   * Compute the per-line GST split + the round-then-sum invoice totals. `ratePercent` is the
   * whole GST rate (e.g. 18); intra-state halves it into CGST + SGST (e.g. 9 + 9), inter-state
   * applies it whole as IGST. A zero rate yields zero tax (the no-GST-profile fallback).
   */
  split(
    lines: ReadonlyArray<TaxLineInput>,
    isInterState: boolean,
    ratePercent: number,
  ): TaxSplitResult {
    const lineResults: LineTaxResult[] = lines.map((line) =>
      this.splitLine(line.amountMinor, isInterState, ratePercent),
    );

    const cgstMinor = lineResults.reduce((sum, l) => sum + l.cgstMinor, 0);
    const sgstMinor = lineResults.reduce((sum, l) => sum + l.sgstMinor, 0);
    const igstMinor = lineResults.reduce((sum, l) => sum + l.igstMinor, 0);

    return {
      lines: lineResults,
      cgstMinor,
      sgstMinor,
      igstMinor,
      taxAmountMinor: cgstMinor + sgstMinor + igstMinor,
      taxRatePercent: ratePercent,
      isInterState,
    };
  }

  /** Round-per-line: each component is rounded to the nearest paise independently. */
  private splitLine(
    amountMinor: number,
    isInterState: boolean,
    ratePercent: number,
  ): LineTaxResult {
    if (isInterState) {
      const igstMinor = Math.round((amountMinor * ratePercent) / 100);
      return {
        taxRatePercent: ratePercent,
        cgstMinor: 0,
        sgstMinor: 0,
        igstMinor,
        taxMinor: igstMinor,
      };
    }
    // Intra-state: CGST and SGST each carry half the rate, rounded independently.
    const halfRate = ratePercent / 2;
    const cgstMinor = Math.round((amountMinor * halfRate) / 100);
    const sgstMinor = Math.round((amountMinor * halfRate) / 100);
    return {
      taxRatePercent: ratePercent,
      cgstMinor,
      sgstMinor,
      igstMinor: 0,
      taxMinor: cgstMinor + sgstMinor,
    };
  }
}

/**
 * Feature 024 (T005) — the Indian financial-year label for an issue date, computed in
 * Asia/Kolkata (NOT UTC). The FY runs Apr 1 → Mar 31: a date in Jan–Mar belongs to the FY
 * that started the previous calendar year. Replaces the UTC-year-based number suffix in the
 * issuer (`new Date().getUTCFullYear()`), which could place a late-March-IST issuance into
 * the wrong year and break the gap-free per-FY series.
 *
 * Example: 2026-03-31 23:30 IST → 'FY2025-26'; 2026-04-01 00:30 IST → 'FY2026-27'.
 */
export function toFinancialYear(date: Date): string {
  // Shift the instant to Asia/Kolkata wall-clock (UTC+5:30, no DST in India) so the
  // Apr-1 boundary is evaluated in IST, then read the IST calendar year + month.
  const istMillis = date.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMillis);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth(); // 0 = Jan … 11 = Dec
  // Jan(0)–Mar(2) belong to the FY that began the previous April.
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `FY${startYear}-${endYearShort}`;
}
