import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Subscription } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { CouponDiscountResolver } from './coupons.service.js';
import { GstInvoicingService } from './gst-invoicing.service.js';
import { InvoiceEvents } from './invoice-events.js';
import {
  InvoiceTaxCalculator,
  toFinancialYear,
  type TaxLineInput,
} from './invoice-tax-calculator.js';

interface LineItemInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
}

// Feature 040 — the plan shape the issuer prices from now carries the plan's own currency + the
// optional per-currency price table (multi-currency, FR-001). The three callers
// (webhook/sweeper×2) already `include: { plan: true }`, so these fields ride for free.
type SubscriptionWithPlan = Subscription & {
  plan: {
    name: string;
    perSeatPriceMinor: number;
    flatPriceMinor: number;
    currency: string;
    pricesByCurrency: Prisma.JsonValue | null;
  } | null;
};

/** One per-currency price entry in Plan.pricesByCurrency. */
interface CurrencyPrice {
  perSeatPriceMinor: number;
  flatPriceMinor: number;
}

/**
 * T048 (feature 015) + feature 024 — the invoice-issuer: the SINGLE write seam shared by the
 * sweeper + webhook. NOT request-scoped (it writes inside the caller's `tx`, scoping by an
 * explicit organizationId, outside any HTTP request) so it must NOT inject TenantPrismaService.
 *
 * Feature 024 makes issuance GST-compliant WITHOUT changing the signature (the three callers
 * are untouched, plus an optional correlationId param with a safe default): it loads the org's
 * BillingGstProfile in-tx, decides intra/inter-state from supplierState vs place-of-supply,
 * computes the per-line CGST/SGST/IGST split (round-then-sum), assigns a GAP-FREE number via
 * the transactional InvoiceSequence (replacing the racy global count), and writes ALL tax +
 * sequence + FY columns + per-line tax in the SAME Invoice INSERT (the append-only trigger
 * refuses any follow-up UPDATE of a non-DRAFT invoice). Emits invoice.issued in-tx.
 *
 * If NO GST profile exists, it falls back to the previous flat behavior (zero CGST/SGST/IGST,
 * isInterState=false, the flat GST_RATE_PERCENT tax) so the three callers + the existing
 * billing tests stay green. Amounts are integer minor units (paise).
 */
@Injectable()
export class InvoiceIssuer {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly taxCalculator: InvoiceTaxCalculator,
    private readonly gst: GstInvoicingService,
    private readonly coupons: CouponDiscountResolver,
    private readonly audit: AuditRecorder,
  ) {}

  async issueInvoice(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      subscription: SubscriptionWithPlan;
      periodStart: Date;
      periodEnd: Date;
      /** Optional audit correlation; a fresh id is minted when the caller omits it. */
      correlationId?: string;
    },
  ): Promise<string> {
    const { organizationId, subscription, periodStart, periodEnd } = params;
    const cid = params.correlationId ?? newCorrelationId();

    // Feature 040 — MULTI-CURRENCY (FR-001). The invoice currency = the plan's currency (the org's
    // selected plan prices in its own currency; FX conversion is OUT). Absent plan ⇒ the env
    // default (the pre-040 behavior — keeps the existing billing tests green).
    const currency = subscription.plan?.currency ?? this.env.billingCurrency;
    const lines = await this.composeLineItems(tx, { ...params, currency });
    const subtotalMinor = lines.reduce(
      (sum, l) => sum + l.quantity * l.unitPriceMinor,
      0,
    );

    // Feature 040 — coupon discount (FR-002/FR-007). The org's redeemed-and-active coupon
    // discounts the SUBTOTAL before tax (per-currency; clamped to the subtotal). The discount is
    // PRO-RATED across the lines so the per-line round-then-sum GST split still reconciles.
    const discount = await this.coupons.resolveActiveDiscount(tx, {
      organizationId,
      currency,
      subtotalMinor,
    });
    const discountMinor = discount?.discountMinor ?? 0;
    const taxableByLine = this.proRateDiscount(
      lines.map((l) => l.quantity * l.unitPriceMinor),
      discountMinor,
    );

    // Load the per-org GST profile (a singleton read via the caller's tx — NOT the tenant
    // client). Absent ⇒ the flat fallback (B2C/no-GST). The profile is mutable; the values we
    // copy onto the invoice below are an IMMUTABLE snapshot.
    const profile = await tx.billingGstProfile.findUnique({
      where: { organizationId },
    });

    const issuedAt = new Date();
    const financialYear = toFinancialYear(issuedAt);
    const taxRatePercent = this.env.gstRatePercent;

    // Tax is computed on the POST-DISCOUNT taxable base (the discounted per-line amounts).
    const lineInputs: TaxLineInput[] = taxableByLine.map((amountMinor) => ({
      amountMinor,
    }));
    const taxableTotalMinor = subtotalMinor - discountMinor;

    // Place of supply drives the split (only when a GST profile exists).
    //  - WITH a profile: supplierState vs place-of-supply state decides intra (CGST+SGST) vs
    //    inter (IGST); the invoice tax IS the round-then-sum of the split (TAX-TOTALS-RECONCILE).
    //  - WITHOUT a profile (B2C/no-GST fallback): NO split (cgst=sgst=igst=0, isInterState=false),
    //    but the invoice still carries the flat GST_RATE_PERCENT tax (the pre-024 behavior) so
    //    the three callers + the existing billing tests stay green.
    let isInterState: boolean;
    let split = this.taxCalculator.split(lineInputs, false, 0); // zero-split default (fallback)
    let taxAmountMinor: number;
    if (profile !== null) {
      isInterState = profile.supplierStateCode !== profile.placeOfSupplyStateCode;
      split = this.taxCalculator.split(lineInputs, isInterState, taxRatePercent);
      taxAmountMinor = split.taxAmountMinor;
    } else {
      isInterState = false;
      // Flat fallback: a single rounded total on the discounted base, NO CGST/SGST/IGST split.
      taxAmountMinor = Math.round((taxableTotalMinor * taxRatePercent) / 100);
    }
    // Feature 040 — the reconcile invariant in ANY currency: subtotal − discount + tax = total.
    const totalMinor = subtotalMinor - discountMinor + taxAmountMinor;

    // GAP-FREE number via the transactional InvoiceSequence (resolved BEFORE the INSERT).
    const invoiceNumber = await this.gst.nextSeriesNumber(
      tx,
      organizationId,
      'INV',
      financialYear,
    );

    const invoice = await tx.invoice.create({
      data: {
        organizationId,
        subscriptionId: subscription.id,
        invoiceNumber,
        status: 'ISSUED',
        periodStart,
        periodEnd,
        currency,
        subtotalMinor,
        discountMinor,
        ...(discount !== null ? { couponCode: discount.code } : {}),
        taxRatePercent,
        taxAmountMinor,
        totalMinor,
        // GST split + supplier/place-of-supply snapshot + FY — ALL in this single INSERT.
        cgstMinor: split.cgstMinor,
        sgstMinor: split.sgstMinor,
        igstMinor: split.igstMinor,
        isInterState,
        financialYear,
        ...(profile !== null
          ? {
              gstin: profile.supplierGstin,
              supplierGstin: profile.supplierGstin,
              supplierStateCode: profile.supplierStateCode,
              placeOfSupply: profile.placeOfSupplyStateCode,
              placeOfSupplyStateCode: profile.placeOfSupplyStateCode,
            }
          : {}),
        issuedAt,
        lineItems: {
          create: lines.map((l, i) => {
            const lineTax = split.lines[i];
            return {
              description: l.description,
              quantity: l.quantity,
              unitPriceMinor: l.unitPriceMinor,
              amountMinor: l.quantity * l.unitPriceMinor,
              // The per-line rate reflects the APPLIED split (the real rate with a profile, 0 in
              // the flat fallback where no per-line GST is computed).
              taxRatePercent: lineTax?.taxRatePercent ?? 0,
              cgstMinor: lineTax?.cgstMinor ?? 0,
              sgstMinor: lineTax?.sgstMinor ?? 0,
              igstMinor: lineTax?.igstMinor ?? 0,
            };
          }),
        },
      },
    });

    await this.audit.record(
      InvoiceEvents.issued({
        organizationId,
        correlationId: cid,
        invoiceId: invoice.id,
        newValue: {
          invoiceNumber,
          financialYear,
          currency,
          subtotalMinor,
          discountMinor,
          ...(discount !== null ? { couponCode: discount.code } : {}),
          taxAmountMinor,
          cgstMinor: split.cgstMinor,
          sgstMinor: split.sgstMinor,
          igstMinor: split.igstMinor,
          totalMinor,
          isInterState,
        },
      }),
      tx,
    );

    return invoice.id;
  }

  private async composeLineItems(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      subscription: SubscriptionWithPlan;
      periodStart: Date;
      currency: string;
    },
  ): Promise<LineItemInput[]> {
    const { organizationId, subscription, periodStart, currency } = params;
    const lines: LineItemInput[] = [];
    const periodLabel = periodStart.toISOString().slice(0, 7);

    const plan = subscription.plan;
    if (plan !== null) {
      // Feature 040 — per-currency pricing (FR-001). When the plan has a pricesByCurrency entry
      // for the resolved currency, price in it; absent ⇒ the plan's base prices (its own currency).
      const price = this.resolveCurrencyPrice(plan, currency);
      if (price.flatPriceMinor > 0) {
        lines.push({
          description: `${plan.name} — base (${periodLabel})`,
          quantity: 1,
          unitPriceMinor: price.flatPriceMinor,
        });
      }
      if (price.perSeatPriceMinor > 0) {
        lines.push({
          description: `${plan.name} — ${subscription.seats} seats (${periodLabel})`,
          quantity: subscription.seats,
          unitPriceMinor: price.perSeatPriceMinor,
        });
      }
    }

    const addOns = await tx.subscriptionAddOn.findMany({
      where: { organizationId, status: 'ENABLED' },
      include: { addOn: true },
    });
    for (const link of addOns) {
      if (link.addOn.priceMinor > 0) {
        lines.push({
          description: `${link.addOn.name} (${periodLabel})`,
          quantity: 1,
          unitPriceMinor: link.addOn.priceMinor,
        });
      }
    }

    if (lines.length === 0) {
      lines.push({
        description: `${plan?.name ?? 'Plan'} (${periodLabel})`,
        quantity: 1,
        unitPriceMinor: 0,
      });
    }
    return lines;
  }

  /**
   * Feature 040 — resolve the per-currency price for a plan + currency (FR-001). When
   * Plan.pricesByCurrency has an entry for `currency` with valid integer minor prices, use it;
   * otherwise fall back to the plan's base perSeatPriceMinor / flatPriceMinor (its own currency).
   * FX conversion is OUT — this is a price LOOKUP, never a conversion.
   */
  private resolveCurrencyPrice(
    plan: { perSeatPriceMinor: number; flatPriceMinor: number; pricesByCurrency: Prisma.JsonValue | null },
    currency: string,
  ): CurrencyPrice {
    const base: CurrencyPrice = {
      perSeatPriceMinor: plan.perSeatPriceMinor,
      flatPriceMinor: plan.flatPriceMinor,
    };
    const table = plan.pricesByCurrency;
    if (table === null || typeof table !== 'object' || Array.isArray(table)) return base;
    const entry = (table as Record<string, unknown>)[currency];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return base;
    const e = entry as Record<string, unknown>;
    const perSeat = e['perSeatPriceMinor'];
    const flat = e['flatPriceMinor'];
    return {
      perSeatPriceMinor:
        typeof perSeat === 'number' && Number.isInteger(perSeat) && perSeat >= 0
          ? perSeat
          : base.perSeatPriceMinor,
      flatPriceMinor:
        typeof flat === 'number' && Number.isInteger(flat) && flat >= 0
          ? flat
          : base.flatPriceMinor,
    };
  }

  /**
   * Feature 040 — pro-rate a subtotal-level discount across the lines so the per-line round-then-
   * sum GST split still reconciles. Each line gets a share proportional to its amount; the
   * rounding remainder lands on the LAST positive line so the shares sum EXACTLY to the discount.
   * Returns the discounted per-line taxable amounts (never negative).
   */
  private proRateDiscount(
    lineAmounts: readonly number[],
    discountMinor: number,
  ): number[] {
    if (discountMinor <= 0) return [...lineAmounts];
    const subtotal = lineAmounts.reduce((s, a) => s + a, 0);
    if (subtotal <= 0) return [...lineAmounts];
    const clamped = Math.min(discountMinor, subtotal);
    const shares = lineAmounts.map((a) =>
      Math.floor((a * clamped) / subtotal),
    );
    const assigned = shares.reduce((s, a) => s + a, 0);
    // Distribute the rounding remainder onto the largest lines first (stable, exact sum).
    let remainder = clamped - assigned;
    const order = lineAmounts
      .map((a, i) => ({ a, i }))
      .sort((x, y) => y.a - x.a);
    for (const { i } of order) {
      if (remainder <= 0) break;
      const lineAmount = lineAmounts[i] ?? 0;
      const share = shares[i] ?? 0;
      if (share < lineAmount) {
        shares[i] = share + 1;
        remainder -= 1;
      }
    }
    return lineAmounts.map((a, i) => Math.max(0, a - (shares[i] ?? 0)));
  }
}
