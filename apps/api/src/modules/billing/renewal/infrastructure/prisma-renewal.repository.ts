import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type {
  BillingConfigPatch,
  BillingConfigRecord,
  BillingConfigRepository,
  DueSubscription,
  RenewalRepository,
} from '../../billing-lifecycle.ports';

const db = () => getClient('primary');

interface SubRow {
  id: string;
  tenantId: string;
  subscriberId: string;
  planId: string;
  status: string;
  periodIndex: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

const intervalDays = (interval: string): number => (interval === 'year' ? 365 : 30);

/** Per-org money-lifecycle config — lazily created with the shipped defaults (042, FR-006/009/010). */
@Injectable()
export class PrismaBillingConfigRepository implements BillingConfigRepository {
  async getOrCreate(tenantId: string): Promise<BillingConfigRecord> {
    const row = await db().billingConfig.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });
    return this.toRecord(row);
  }

  async update(tenantId: string, patch: BillingConfigPatch): Promise<BillingConfigRecord> {
    const row = await db().billingConfig.update({
      where: { tenantId },
      data: {
        ...(patch.graceDays !== undefined ? { graceDays: patch.graceDays } : {}),
        ...(patch.retryDaysOffsets !== undefined
          ? { retryDaysOffsets: patch.retryDaysOffsets }
          : {}),
        ...(patch.defaultCancelPolicy !== undefined
          ? { defaultCancelPolicy: patch.defaultCancelPolicy }
          : {}),
        ...(patch.selfServiceRefundEnabled !== undefined
          ? { selfServiceRefundEnabled: patch.selfServiceRefundEnabled }
          : {}),
        ...(patch.cancelDayConsumed !== undefined
          ? { cancelDayConsumed: patch.cancelDayConsumed }
          : {}),
        ...(patch.renewalLeadDays !== undefined ? { renewalLeadDays: patch.renewalLeadDays } : {}),
      },
    });
    return this.toRecord(row);
  }

  private toRecord(row: {
    tenantId: string;
    graceDays: number;
    retryDaysOffsets: number[];
    defaultCancelPolicy: string;
    selfServiceRefundEnabled: boolean;
    cancelDayConsumed: boolean;
    renewalLeadDays: number;
  }): BillingConfigRecord {
    return {
      tenantId: row.tenantId,
      graceDays: row.graceDays,
      retryDaysOffsets: row.retryDaysOffsets,
      defaultCancelPolicy: row.defaultCancelPolicy as 'end_of_period' | 'immediate',
      selfServiceRefundEnabled: row.selfServiceRefundEnabled,
      cancelDayConsumed: row.cancelDayConsumed,
      renewalLeadDays: row.renewalLeadDays,
    };
  }
}

/**
 * Subscription renewal/lapse store (042, INV-R4/R8/R10). The renewal + lapse sweeps claim due rows with
 * `FOR UPDATE SKIP LOCKED` (no double-claim across worker ticks). `raiseRenewalInvoice` is at-most-once on
 * the `(tenantId, subscriptionId, periodIndex)` unique; `extendPeriod` advances ONLY from the seen period
 * index (a conditional updateMany) so a replayed tick extends at most once. Tenant-scoped throughout.
 */
@Injectable()
export class PrismaRenewalRepository implements RenewalRepository {
  async claimDueForRenewal(now: Date, leadDays: number, limit: number): Promise<DueSubscription[]> {
    const cutoff = new Date(now.getTime() + leadDays * 24 * 60 * 60 * 1000);
    return this.claim(
      Prisma.sql`status = 'active' AND cancel_at_period_end = false AND current_period_end <= ${cutoff}`,
      limit,
    );
  }

  async claimLapsed(now: Date, limit: number): Promise<DueSubscription[]> {
    // Subscriptions whose period has ended and are either marked cancel-at-period-end or past_due.
    return this.claim(
      Prisma.sql`status IN ('active','past_due') AND current_period_end <= ${now} AND (cancel_at_period_end = true OR status = 'past_due')`,
      limit,
    );
  }

  private async claim(where: Prisma.Sql, limit: number): Promise<DueSubscription[]> {
    return db().$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM billing_subscription
        WHERE ${where}
        ORDER BY current_period_end
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      `);
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      const rows = await tx.billingSubscription.findMany({
        where: { id: { in: ids } },
        include: { plan: true },
      });
      return rows.map((r) => this.toDue(r, r.plan.priceCents, r.plan.currency, r.plan.interval));
    });
  }

  async byId(tenantId: string, subscriptionId: string): Promise<DueSubscription | null> {
    const row = await db().billingSubscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    });
    if (!row) return null;
    return this.toDue(row, row.plan.priceCents, row.plan.currency, row.plan.interval);
  }

  async raiseRenewalInvoice(input: {
    tenantId: string;
    subscription: DueSubscription;
    nextPeriodIndex: number;
    now: Date;
  }): Promise<{ invoiceId: string; created: boolean }> {
    try {
      const inv = await db().billingInvoice.create({
        data: {
          tenantId: input.tenantId,
          subscriberId: input.subscription.subscriberId,
          kind: 'renewal',
          subscriptionId: input.subscription.id,
          periodIndex: input.nextPeriodIndex,
          planId: input.subscription.planId,
          amountCents: input.subscription.priceCents,
          currency: input.subscription.currency,
          createdAt: input.now,
        },
      });
      return { invoiceId: inv.id, created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().billingInvoice.findFirst({
          where: {
            tenantId: input.tenantId,
            subscriptionId: input.subscription.id,
            periodIndex: input.nextPeriodIndex,
          },
        });
        return { invoiceId: existing!.id, created: false };
      }
      throw e;
    }
  }

  async extendPeriod(input: {
    tenantId: string;
    subscriptionId: string;
    fromPeriodIndex: number;
    newPeriodStart: Date;
    newPeriodEnd: Date;
    now: Date;
  }): Promise<boolean> {
    const res = await db().billingSubscription.updateMany({
      // At-most-once: advance ONLY from the seen period index (a replayed tick sees the advanced index).
      where: {
        id: input.subscriptionId,
        tenantId: input.tenantId,
        periodIndex: input.fromPeriodIndex,
      },
      data: {
        periodIndex: input.fromPeriodIndex + 1,
        currentPeriodStart: input.newPeriodStart,
        currentPeriodEnd: input.newPeriodEnd,
        status: 'active',
      },
    });
    return res.count > 0;
  }

  async markPastDue(tenantId: string, subscriptionId: string, _now: Date): Promise<void> {
    await db().billingSubscription.updateMany({
      where: { id: subscriptionId, tenantId, status: 'active' },
      data: { status: 'past_due' },
    });
  }

  async markActive(tenantId: string, subscriptionId: string, _now: Date): Promise<void> {
    await db().billingSubscription.updateMany({
      where: { id: subscriptionId, tenantId, status: 'past_due' },
      data: { status: 'active' },
    });
  }

  async cancel(input: {
    tenantId: string;
    subscriptionId: string;
    atPeriodEnd: boolean;
    now: Date;
  }): Promise<void> {
    if (input.atPeriodEnd) {
      // End-of-period: no further renewals; the row stays active until the lapse sweep at period end.
      await db().billingSubscription.updateMany({
        where: { id: input.subscriptionId, tenantId: input.tenantId },
        data: { cancelAtPeriodEnd: true },
      });
    } else {
      await db().billingSubscription.updateMany({
        where: { id: input.subscriptionId, tenantId: input.tenantId },
        data: { status: 'canceled', canceledAt: input.now },
      });
    }
  }

  private toDue(
    r: SubRow,
    priceCents: number,
    currency: string,
    interval: string,
  ): DueSubscription {
    return {
      id: r.id,
      tenantId: r.tenantId,
      subscriberId: r.subscriberId,
      planId: r.planId,
      priceCents,
      currency,
      intervalDays: intervalDays(interval),
      periodIndex: r.periodIndex,
      currentPeriodStart: r.currentPeriodStart,
      currentPeriodEnd: r.currentPeriodEnd,
      cancelAtPeriodEnd: r.cancelAtPeriodEnd,
      status: r.status as DueSubscription['status'],
    };
  }
}
