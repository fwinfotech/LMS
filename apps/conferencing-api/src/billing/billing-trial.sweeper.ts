import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, type PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { BillingEvents } from './billing-events.js';
import {
  BILLING_NOTIFICATION_PORT,
  type BillingNotificationIntent,
  type BillingNotificationPort,
} from './billing-notification.port.js';
import { InvoiceIssuer } from './invoice-issuer.service.js';

/**
 * T040 — server-authoritative trial/period/grant transitions (research B3,
 * Article X). Each run, in one transaction: claim due rows with FOR UPDATE SKIP
 * LOCKED + perform GUARDED updateMany transitions (exactly-once under retries/
 * restarts/duplicate ticks):
 *   (a) TRIALING & trialEndsAt <= now → convert (plan + payment present) or lapse;
 *   (b) ACTIVE & currentPeriodEnd <= now → roll the period over (+ issue the next
 *       invoice via InvoicesService);
 *   (c) SeatGrant ACTIVE & expiresAt <= now → expire (withdraw the extra seats).
 * Each emits its typed event with actorType:'SYSTEM' INSIDE the same transaction,
 * plus a structured heartbeat log every run (a missed tick is detectable — P0).
 *
 * The @Cron is gated by BILLING_TRIAL_SWEEP_ENABLED (OFF in dev/test); tests
 * invoke sweep() directly (timing-independent).
 */
@Injectable()
export class BillingTrialSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(BILLING_NOTIFICATION_PORT)
    private readonly notifications: BillingNotificationPort,
    private readonly audit: AuditRecorder,
    private readonly invoices: InvoiceIssuer,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async cron(): Promise<void> {
    if (!this.env.billingTrialSweepEnabled) return;
    await this.sweep();
  }

  /** The directly-invokable transition pass (Article X, server-authoritative). */
  async sweep(): Promise<{
    converted: number;
    lapsed: number;
    rolledOver: number;
    grantsExpired: number;
  }> {
    const ranAt = new Date();
    const runCid = correlationId();

    const trials = await this.sweepTrials(ranAt, runCid);
    const rolledOver = await this.sweepPeriods(ranAt, runCid);
    const grantsExpired = await this.sweepGrants(ranAt, runCid);

    // Feature 016: fire the billing-notice intents AFTER the trial transaction has
    // committed (the audit row for the transition is in-tx; the NOTICE delivery is a
    // post-commit side effect). Delivering inside the tx would deadlock — the bound
    // delivery adapter writes + audits on a fresh connection while this tx still holds
    // the per-org audit-chain advisory lock for the same org.
    for (const intent of trials.notifications) {
      await this.notifications.notify(intent);
    }

    const result = {
      converted: trials.converted,
      lapsed: trials.lapsed,
      rolledOver,
      grantsExpired,
    };
    this.logger.log(
      {
        sweeper: 'billing-trial',
        ranAt: ranAt.toISOString(),
        ...result,
      },
      'sweeper heartbeat',
    );
    return result;
  }

  private async sweepTrials(
    ranAt: Date,
    runCid: string,
  ): Promise<{
    converted: number;
    lapsed: number;
    notifications: BillingNotificationIntent[];
  }> {
    const notifications: BillingNotificationIntent[] = [];
    const counts = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Subscription"
          WHERE "status" = 'TRIALING' AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let converted = 0;
      let lapsed = 0;
      for (const { id } of due) {
        const sub = await tx.subscription.findUnique({ where: { id } });
        if (sub === null) continue;

        const hasPaymentMethod =
          (await tx.paymentMethodRef.count({ where: { subscriptionId: id } })) > 0;
        const canConvert = sub.planId !== null && hasPaymentMethod;

        if (canConvert) {
          const periodStart = ranAt;
          const periodEnd = new Date(ranAt.getTime() + 30 * 86_400_000);
          const result = await tx.subscription.updateMany({
            where: { id, status: 'TRIALING' },
            data: {
              status: 'ACTIVE',
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd,
            },
          });
          if (result.count !== 1) continue; // someone else transitioned it
          const full = await tx.subscription.findUniqueOrThrow({
            where: { id },
            include: { plan: true },
          });
          await this.invoices.issueInvoice(tx, {
            organizationId: sub.organizationId,
            subscription: full,
            periodStart,
            periodEnd,
            correlationId: runCid,
          });
          await this.audit.record(
            BillingEvents.trialConverted({
              organizationId: sub.organizationId,
              correlationId: runCid,
            }),
            tx,
          );
          notifications.push({
            organizationId: sub.organizationId,
            kind: 'trial_converted',
            correlationId: runCid,
          });
          converted += 1;
        } else {
          const result = await tx.subscription.updateMany({
            where: { id, status: 'TRIALING' },
            data: { status: 'LAPSED' },
          });
          if (result.count !== 1) continue;
          await this.audit.record(
            BillingEvents.trialLapsed({
              organizationId: sub.organizationId,
              correlationId: runCid,
            }),
            tx,
          );
          notifications.push({
            organizationId: sub.organizationId,
            kind: 'trial_lapsed',
            correlationId: runCid,
          });
          lapsed += 1;
        }
      }
      return { converted, lapsed };
    });
    return { ...counts, notifications };
  }

  private async sweepPeriods(ranAt: Date, runCid: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "Subscription"
          WHERE "status" = 'ACTIVE' AND "currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let rolledOver = 0;
      for (const { id } of due) {
        const sub = await tx.subscription.findUnique({ where: { id } });
        if (sub === null || sub.currentPeriodEnd === null) continue;
        const periodStart = sub.currentPeriodEnd;
        const periodEnd = new Date(periodStart.getTime() + 30 * 86_400_000);
        // GUARDED transition — only roll forward from the exact current period end.
        const result = await tx.subscription.updateMany({
          where: { id, status: 'ACTIVE', currentPeriodEnd: sub.currentPeriodEnd },
          data: { currentPeriodStart: periodStart, currentPeriodEnd: periodEnd },
        });
        if (result.count !== 1) continue;
        const full = await tx.subscription.findUniqueOrThrow({
          where: { id },
          include: { plan: true },
        });
        await this.invoices.issueInvoice(tx, {
          organizationId: sub.organizationId,
          subscription: full,
          periodStart,
          periodEnd,
          correlationId: runCid,
        });
        await this.audit.record(
          BillingEvents.periodRolledOver({
            organizationId: sub.organizationId,
            correlationId: runCid,
            newValue: {
              currentPeriodStart: periodStart.toISOString(),
              currentPeriodEnd: periodEnd.toISOString(),
            },
          }),
          tx,
        );
        rolledOver += 1;
      }
      return rolledOver;
    });
  }

  private async sweepGrants(ranAt: Date, runCid: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "SeatGrant"
          WHERE "status" = 'ACTIVE' AND "expiresAt" IS NOT NULL AND "expiresAt" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let grantsExpired = 0;
      for (const { id } of due) {
        const grant = await tx.seatGrant.findUnique({ where: { id } });
        if (grant === null) continue;
        const result = await tx.seatGrant.updateMany({
          where: { id, status: 'ACTIVE' },
          data: { status: 'EXPIRED' },
        });
        if (result.count !== 1) continue;
        await this.audit.record(
          BillingEvents.seatGrantExpired({
            organizationId: grant.organizationId,
            actor: { actorType: 'SYSTEM' },
            correlationId: runCid,
            grantId: grant.id,
            newValue: { status: 'EXPIRED' },
          }),
          tx,
        );
        grantsExpired += 1;
      }
      return grantsExpired;
    });
  }
}
