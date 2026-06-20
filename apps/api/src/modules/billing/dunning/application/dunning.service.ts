import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort } from '@repo/shared-kernel';

import { AUDIT_RECORD } from '../../../../common/tokens';
import {
  type BillingConfigRepository,
  type DunningCycle,
  type DunningRepository,
  type RenewalRepository,
  type RevokeEntitlementPort,
} from '../../billing-lifecycle.ports';
import {
  BILLING_CONFIG_REPOSITORY,
  DUNNING_REPOSITORY,
  RENEWAL_REPOSITORY,
  REVOKE_ENTITLEMENT_PORT,
} from '../../billing-lifecycle.tokens';
import { SETTLEMENT_RAIL, type SettlementRail } from '../../renewal/application/renewal.service';
import { dunningSchedule, nextRetryAt } from '../domain/dunning-schedule';

export interface DunningRetryInput {
  /** The id of the renewal invoice to re-settle. */
  readonly invoiceId: string;
  readonly amountCents: number;
}

/** The result of a single dunning step. */
export interface DunningStepResult {
  readonly subscriptionId: string;
  readonly outcome: 'recovered' | 'retried' | 'exhausted' | 'noop';
  readonly attemptsMade: number;
}

/**
 * Drives the bounded dunning sequence after a failed subscription payment (042, FR-006/007/008;
 * INV-R5/R6). `recordFailure` moves the subscription to `past_due`, opens a `SubscriptionDunning` cycle
 * (grace window + first retry from `BillingConfig`), and emits `PaymentFailed` (033 notifies). `runRetry`
 * re-settles via 029's exactly-once `pay` keyed on `(subscriptionId, attemptIndex)`: on success the cycle
 * is `recovered`, the subscription returns to `active`, and ZERO further retries/messages are emitted
 * (INV-R6); on failure the attempt count advances and the next retry is scheduled, unless the schedule is
 * exhausted. `exhaust` (at the grace end, schedule spent) cancels the subscription and revokes its
 * entitlement (INV-R5) — access closes ONLY here, never earlier. Idempotent: the repository owns the
 * exactly-once transitions; re-running a step is a no-op once recovered/exhausted. Clock supplied by caller.
 */
@Injectable()
export class DunningService {
  constructor(
    @Inject(DUNNING_REPOSITORY) private readonly dunning: DunningRepository,
    @Inject(RENEWAL_REPOSITORY) private readonly subs: RenewalRepository,
    @Inject(BILLING_CONFIG_REPOSITORY) private readonly configs: BillingConfigRepository,
    @Inject(SETTLEMENT_RAIL) private readonly rail: SettlementRail,
    @Inject(REVOKE_ENTITLEMENT_PORT) private readonly revoke: RevokeEntitlementPort,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** A subscription payment failed → past_due + open dunning cycle + first retry scheduled (FR-006). */
  async recordFailure(
    tenantId: string,
    subscriptionId: string,
    now: Date,
    lastError?: string,
  ): Promise<DunningCycle> {
    const cfg = await this.configs.getOrCreate(tenantId);
    const schedule = dunningSchedule(
      { retryDaysOffsets: cfg.retryDaysOffsets, graceDays: cfg.graceDays },
      now,
    );
    const firstRetry = schedule.retryAts[0] ?? null;
    const { cycle, created } = await this.dunning.open({
      tenantId,
      subscriptionId,
      firstFailedAt: now,
      graceEndsAt: schedule.graceEndsAt,
      nextRetryAt: firstRetry,
    });
    if (created) {
      await this.subs.markPastDue(tenantId, subscriptionId, now);
      await this.audit.record({
        action: 'billing.dunning.step',
        tenantId,
        resource: 'billing_subscription',
        resourceId: subscriptionId,
        metadata: { step: 'payment_failed', graceEndsAt: schedule.graceEndsAt.toISOString() },
        occurredAt: now,
      });
    }
    void lastError;
    return cycle;
  }

  /** Run one scheduled retry for a cycle: re-settle; success recovers, failure advances/exhausts. */
  async runRetry(
    cycle: DunningCycle,
    retry: DunningRetryInput,
    now: Date,
  ): Promise<DunningStepResult> {
    if (cycle.status !== 'dunning') {
      return {
        subscriptionId: cycle.subscriptionId,
        outcome: 'noop',
        attemptsMade: cycle.attemptsMade,
      };
    }
    const attemptIndex = cycle.attemptsMade;
    const settle = await this.rail.pay({
      tenantId: cycle.tenantId,
      invoiceId: retry.invoiceId,
      idempotencyKey: `dunning:${cycle.subscriptionId}:${attemptIndex}`,
      amountCents: retry.amountCents,
    });

    if (settle.invoiceStatus === 'paid') {
      // Recovery — back to active, stop all further retries/messages (INV-R6). The DB flip is exactly-once;
      // a stale/replayed cycle that already recovered is a no-op (no second markActive/message).
      const flipped = await this.dunning.recover(cycle.tenantId, cycle.id, now);
      if (!flipped) {
        return {
          subscriptionId: cycle.subscriptionId,
          outcome: 'noop',
          attemptsMade: cycle.attemptsMade,
        };
      }
      await this.subs.markActive(cycle.tenantId, cycle.subscriptionId, now);
      await this.audit.record({
        action: 'billing.dunning.step',
        tenantId: cycle.tenantId,
        resource: 'billing_subscription',
        resourceId: cycle.subscriptionId,
        metadata: { step: 'recovered', attemptsMade: attemptIndex + 1 },
        occurredAt: now,
      });
      return {
        subscriptionId: cycle.subscriptionId,
        outcome: 'recovered',
        attemptsMade: attemptIndex + 1,
      };
    }

    // Retry failed — advance the attempt count and schedule the next, or leave it for exhaustion.
    const cfg = await this.configs.getOrCreate(cycle.tenantId);
    const attemptsMade = attemptIndex + 1;
    const next = nextRetryAt(
      { retryDaysOffsets: cfg.retryDaysOffsets, graceDays: cfg.graceDays },
      cycle.firstFailedAt,
      attemptsMade,
    );
    await this.dunning.recordRetry(
      cycle.tenantId,
      cycle.id,
      attemptsMade,
      next,
      'settlement_failed',
      now,
    );
    await this.audit.record({
      action: 'billing.dunning.step',
      tenantId: cycle.tenantId,
      resource: 'billing_subscription',
      resourceId: cycle.subscriptionId,
      metadata: { step: 'retry_failed', attemptsMade, nextRetryAt: next?.toISOString() ?? null },
      occurredAt: now,
    });
    return { subscriptionId: cycle.subscriptionId, outcome: 'retried', attemptsMade };
  }

  /**
   * The grace window has ended with the schedule unrecovered → cancel + revoke (INV-R5). Access closes
   * ONLY here. Idempotent: an already-exhausted cycle is a no-op.
   */
  async exhaust(cycle: DunningCycle, accountId: string, now: Date): Promise<DunningStepResult> {
    // The DB flip is exactly-once: only the FIRST exhaust of a `dunning` cycle cancels + revokes. A stale
    // in-memory cycle replayed against an already-exhausted row is a no-op (revoke fires at most once, R10).
    const flipped = await this.dunning.exhaust(cycle.tenantId, cycle.id, now);
    if (!flipped) {
      return {
        subscriptionId: cycle.subscriptionId,
        outcome: 'noop',
        attemptsMade: cycle.attemptsMade,
      };
    }
    await this.subs.cancel({
      tenantId: cycle.tenantId,
      subscriptionId: cycle.subscriptionId,
      atPeriodEnd: false,
      now,
    });
    await this.revoke.revokeForSubscription(
      cycle.tenantId,
      accountId,
      cycle.subscriptionId,
      'subscription_canceled',
    );
    await this.audit.record({
      action: 'billing.dunning.step',
      tenantId: cycle.tenantId,
      resource: 'billing_subscription',
      resourceId: cycle.subscriptionId,
      metadata: { step: 'exhausted', attemptsMade: cycle.attemptsMade },
      occurredAt: now,
    });
    return {
      subscriptionId: cycle.subscriptionId,
      outcome: 'exhausted',
      attemptsMade: cycle.attemptsMade,
    };
  }
}
