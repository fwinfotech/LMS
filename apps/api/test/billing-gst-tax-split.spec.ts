/**
 * Feature 024 — TAX-TOTALS-RECONCILE (SC-001/SC-002). The GST split is driven by place of
 * supply: an INTRA-state supply (supplierState === placeOfSupply) yields CGST + SGST (each
 * rate/2) with IGST=0 and cgst+sgst==taxAmount; an INTER-state supply yields IGST==taxAmount
 * with CGST=SGST=0. The invoice tax is the round-then-sum of the per-line tax — NEVER the
 * invoice total rounded independently — so sum(line tax) == invoice tax EXACTLY.
 *
 * The PURE calculator + the FY helper are unit-tested here; the issuer is exercised end-to-end
 * against a real org + GST profile so the place-of-supply → split wiring is proven.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { issueInvoiceViaIssuer, seedGstProfile } from './billing-helpers.js';
import {
  InvoiceTaxCalculator,
  toFinancialYear,
} from '../src/billing/invoice-tax-calculator.js';

describe('GST tax split — TAX-TOTALS-RECONCILE (SC-001/SC-002)', () => {
  const calc = new InvoiceTaxCalculator();

  describe('the pure calculator', () => {
    it('INTRA-state: rate splits into CGST + SGST halves, IGST=0, cgst+sgst==taxAmount', () => {
      const split = calc.split([{ amountMinor: 499500 }], false, 18);
      expect(split.isInterState).toBe(false);
      expect(split.igstMinor).toBe(0);
      expect(split.cgstMinor).toBe(44955); // round(499500 * 9 / 100)
      expect(split.sgstMinor).toBe(44955);
      expect(split.cgstMinor + split.sgstMinor).toBe(split.taxAmountMinor);
      expect(split.taxAmountMinor).toBe(89910); // == round(499500 * 18 / 100)
    });

    it('INTER-state: full rate is IGST, CGST=SGST=0, igst==taxAmount', () => {
      const split = calc.split([{ amountMinor: 499500 }], true, 18);
      expect(split.isInterState).toBe(true);
      expect(split.cgstMinor).toBe(0);
      expect(split.sgstMinor).toBe(0);
      expect(split.igstMinor).toBe(89910);
      expect(split.igstMinor).toBe(split.taxAmountMinor);
    });

    it('round-then-sum: sum(line tax) == invoice tax across many odd-paise lines', () => {
      // Odd amounts force per-line rounding; the invoice tax must equal the SUM of rounded
      // line tax (NOT the invoice total rounded once, which would drift).
      const lines = [
        { amountMinor: 333 },
        { amountMinor: 777 },
        { amountMinor: 12_345 },
        { amountMinor: 1 },
      ];
      const split = calc.split(lines, false, 18);
      const lineSumCgst = split.lines.reduce((s, l) => s + l.cgstMinor, 0);
      const lineSumSgst = split.lines.reduce((s, l) => s + l.sgstMinor, 0);
      const lineSumTax = split.lines.reduce((s, l) => s + l.taxMinor, 0);
      expect(split.cgstMinor).toBe(lineSumCgst);
      expect(split.sgstMinor).toBe(lineSumSgst);
      expect(split.taxAmountMinor).toBe(lineSumTax);
      expect(split.cgstMinor + split.sgstMinor + split.igstMinor).toBe(
        split.taxAmountMinor,
      );
    });

    it('a zero rate (no GST profile fallback) yields zero tax', () => {
      const split = calc.split([{ amountMinor: 499500 }], false, 0);
      expect(split.taxAmountMinor).toBe(0);
      expect(split.cgstMinor).toBe(0);
      expect(split.sgstMinor).toBe(0);
      expect(split.igstMinor).toBe(0);
    });
  });

  describe('toFinancialYear (Asia/Kolkata, Apr–Mar)', () => {
    it('a late-March-IST instant belongs to the FY that started the prior April', () => {
      // 2026-03-31 23:30 IST == 2026-03-31 18:00 UTC.
      expect(toFinancialYear(new Date('2026-03-31T18:00:00.000Z'))).toBe('FY2025-26');
    });
    it('an early-April-IST instant belongs to the new FY', () => {
      // 2026-04-01 00:30 IST == 2026-03-31 19:00 UTC.
      expect(toFinancialYear(new Date('2026-03-31T19:00:00.000Z'))).toBe('FY2026-27');
    });
    it('the IST boundary is NOT the UTC boundary (the bug it replaces)', () => {
      // 2026-04-01 02:00 UTC == 2026-04-01 07:30 IST → FY2026-27 either way (sanity).
      expect(toFinancialYear(new Date('2026-04-01T02:00:00.000Z'))).toBe('FY2026-27');
      // 2026-03-31 20:00 UTC == 2026-04-01 01:30 IST → IST says new FY; UTC year is still 2026.
      expect(toFinancialYear(new Date('2026-03-31T20:00:00.000Z'))).toBe('FY2026-27');
    });
  });

  describe('the issuer wires place of supply → the split', () => {
    let h: Harness;

    beforeAll(async () => {
      h = await createHarness();
    });
    afterAll(async () => {
      await h.close();
    });

    it('INTRA-state profile (supplier==place) → CGST+SGST, IGST=0, line sum reconciles', async () => {
      const org: TestOrg = await createOrgWithOwner(h);
      await seedGstProfile(h, org, {
        supplierStateCode: '27',
        placeOfSupplyStateCode: '27',
      });
      const invoiceId = await issueInvoiceViaIssuer(h, org);
      const inv = await h.prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { lineItems: true },
      });
      expect(inv.isInterState).toBe(false);
      expect(inv.igstMinor).toBe(0);
      expect(inv.cgstMinor + inv.sgstMinor).toBe(inv.taxAmountMinor);
      const lineCgst = inv.lineItems.reduce((s, l) => s + l.cgstMinor, 0);
      const lineSgst = inv.lineItems.reduce((s, l) => s + l.sgstMinor, 0);
      const lineIgst = inv.lineItems.reduce((s, l) => s + l.igstMinor, 0);
      expect(lineCgst).toBe(inv.cgstMinor);
      expect(lineSgst).toBe(inv.sgstMinor);
      expect(lineIgst).toBe(inv.igstMinor);
      expect(inv.supplierStateCode).toBe('27');
      expect(inv.placeOfSupplyStateCode).toBe('27');
    });

    it('INTER-state profile (supplier!=place) → IGST==taxAmount, CGST=SGST=0', async () => {
      const org: TestOrg = await createOrgWithOwner(h);
      await seedGstProfile(h, org, {
        supplierStateCode: '27',
        placeOfSupplyStateCode: '29',
      });
      const invoiceId = await issueInvoiceViaIssuer(h, org);
      const inv = await h.prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      expect(inv.isInterState).toBe(true);
      expect(inv.cgstMinor).toBe(0);
      expect(inv.sgstMinor).toBe(0);
      expect(inv.igstMinor).toBe(inv.taxAmountMinor);
      expect(inv.taxAmountMinor).toBeGreaterThan(0);
    });

    it('no GST profile → flat fallback (zero CGST/SGST/IGST, isInterState=false) — pre-024 behavior preserved', async () => {
      const org: TestOrg = await createOrgWithOwner(h);
      const invoiceId = await issueInvoiceViaIssuer(h, org);
      const inv = await h.prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      expect(inv.isInterState).toBe(false);
      expect(inv.cgstMinor).toBe(0);
      expect(inv.sgstMinor).toBe(0);
      expect(inv.igstMinor).toBe(0);
      // The flat taxAmount still rides the existing GST_RATE_PERCENT.
      expect(inv.taxAmountMinor).toBeGreaterThan(0);
    });
  });
});
