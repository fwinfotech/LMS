import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Subscription } from '@repo/database';
import { API_ENV, type ApiEnv } from '../config/env.js';

interface LineItemInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
}

type SubscriptionWithPlan = Subscription & {
  plan: { name: string; perSeatPriceMinor: number; flatPriceMinor: number } | null;
};

/**
 * T048 — the invoice-issuer (the write half of US4, shared by the sweeper +
 * webhook). NOT request-scoped: it composes line items from the plan/seats/add-ons
 * snapshot, computes GST from GST_RATE_PERCENT, assigns a stable invoiceNumber, and
 * writes the Invoice + line items inside the caller's `tx` (with an explicit
 * organizationId). Amounts are integer minor units (paise).
 */
@Injectable()
export class InvoiceIssuer {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async issueInvoice(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      subscription: SubscriptionWithPlan;
      periodStart: Date;
      periodEnd: Date;
    },
  ): Promise<string> {
    const { organizationId, subscription, periodStart, periodEnd } = params;
    const lines = await this.composeLineItems(tx, params);
    const subtotalMinor = lines.reduce(
      (sum, l) => sum + l.quantity * l.unitPriceMinor,
      0,
    );
    const taxRatePercent = this.env.gstRatePercent;
    const taxAmountMinor = Math.round((subtotalMinor * taxRatePercent) / 100);
    const totalMinor = subtotalMinor + taxAmountMinor;
    const invoiceNumber = await this.nextInvoiceNumber(tx);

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
        lineItems: {
          create: lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: l.quantity * l.unitPriceMinor,
          })),
        },
      },
    });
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

  private async nextInvoiceNumber(tx: Prisma.TransactionClient): Promise<string> {
    const year = new Date().getUTCFullYear();
    const count = await tx.invoice.count();
    const seq = String(count + 1).padStart(6, '0');
    return `INV-${year}-${seq}`;
  }
}
