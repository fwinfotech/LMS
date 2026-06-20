import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Subscription } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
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

type SubscriptionWithPlan = Subscription & {
  plan: { name: string; perSeatPriceMinor: number; flatPriceMinor: number } | null;
};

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
    const lines = await this.composeLineItems(tx, params);
    const subtotalMinor = lines.reduce(
      (sum, l) => sum + l.quantity * l.unitPriceMinor,
      0,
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

    const lineInputs: TaxLineInput[] = lines.map((l) => ({
      amountMinor: l.quantity * l.unitPriceMinor,
    }));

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
      // Flat fallback: a single rounded total, NO CGST/SGST/IGST split.
      taxAmountMinor = Math.round((subtotalMinor * taxRatePercent) / 100);
    }
    const totalMinor = subtotalMinor + taxAmountMinor;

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
        currency: this.env.billingCurrency,
        subtotalMinor,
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
          subtotalMinor,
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
    },
  ): Promise<LineItemInput[]> {
    const { organizationId, subscription, periodStart } = params;
    const lines: LineItemInput[] = [];
    const periodLabel = periodStart.toISOString().slice(0, 7);

    const plan = subscription.plan;
    if (plan !== null) {
      if (plan.flatPriceMinor > 0) {
        lines.push({
          description: `${plan.name} — base (${periodLabel})`,
          quantity: 1,
          unitPriceMinor: plan.flatPriceMinor,
        });
      }
      if (plan.perSeatPriceMinor > 0) {
        lines.push({
          description: `${plan.name} — ${subscription.seats} seats (${periodLabel})`,
          quantity: subscription.seats,
          unitPriceMinor: plan.perSeatPriceMinor,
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
}
