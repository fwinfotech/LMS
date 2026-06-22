import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 040 — typed monetization-depth audit-event constructors (metering / COGS / dunning /
 * coupons). Mirrors billing-events.ts: parameter shapes carry FACTS / ids / counts / minor
 * amounts — NEVER a card number, payment-method token, or processor secret (the 015/024 PII-
 * free + card-data-free precedent). Every event flows through the UNCHANGED
 * `AuditRecorder.record(event, tx)` (the live 009 hash-chained store) in the SAME transaction as
 * the state change, so there is no unaudited path. They consume the `metering.*` / `cogs.*` /
 * `dunning.*` / `coupon.*` action strings the shared `BILLING_ACTIONS` catalog defines (already
 * registered in the recorder allow-list) — they do not re-declare them.
 *
 * Server-driven transitions (the meter / COGS / dunning sweepers, and webhook-applied dunning
 * effects) use `actorType: 'SYSTEM'`; an org's coupon redemption uses `actorType: 'ACCOUNT'`.
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function meteringEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: Actor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  const actorFields =
    p.actor.actorType === 'ACCOUNT'
      ? { actorType: 'ACCOUNT' as const, actorAccountId: p.actor.actorAccountId }
      : { actorType: 'SYSTEM' as const };
  return {
    organizationId: p.organizationId,
    ...actorFields,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const MeteringEvents = {
  /** An APPEND-ONLY MeteredUsage fact recorded by the server-authoritative meter sweep. */
  usageRecorded: (p: {
    organizationId: string;
    correlationId: string;
    meteredUsageId: string;
    meter: string;
    periodKey: string;
    quantityMicro: bigint;
  }): AuditEventInput =>
    meteringEvent(
      'metering.usage_recorded',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'MeteredUsage',
        targetId: p.meteredUsageId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          meter: p.meter,
          periodKey: p.periodKey,
          // BigInt is not JSON-serializable in the audit payload — record the decimal string.
          quantityMicro: p.quantityMicro.toString(),
        },
      },
    ),

  /** A COGS read-model refresh run summary (content-free counts). */
  cogsRefreshed: (p: {
    organizationId: string;
    correlationId: string;
    refreshRunId: string;
    factsWritten: number;
    totalCostMinor: number;
  }): AuditEventInput =>
    meteringEvent(
      'cogs.refreshed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'CogsRefreshRun',
        targetId: p.refreshRunId,
        correlationId: p.correlationId,
      },
      { newValue: { factsWritten: p.factsWritten, totalCostMinor: p.totalCostMinor } },
    ),

  /** A PAYMENT_FAILED opened a server-authoritative dunning schedule. */
  dunningOpened: (p: {
    organizationId: string;
    correlationId: string;
    scheduleId: string;
    maxAttempts: number;
  }): AuditEventInput =>
    meteringEvent(
      'dunning.opened',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'DunningSchedule',
        targetId: p.scheduleId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'RETRYING', maxAttempts: p.maxAttempts } },
    ),

  /** A dunning retry attempt advanced by the sweeper (exactly-once per attempt). */
  dunningAttemptAdvanced: (p: {
    organizationId: string;
    correlationId: string;
    scheduleId: string;
    attempt: number;
  }): AuditEventInput =>
    meteringEvent(
      'dunning.attempt_advanced',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'DunningSchedule',
        targetId: p.scheduleId,
        correlationId: p.correlationId,
      },
      { newValue: { attempt: p.attempt } },
    ),

  /** A dunning schedule exhausted its attempts → the subscription lapsed. */
  dunningExhausted: (p: {
    organizationId: string;
    correlationId: string;
    scheduleId: string;
    attempt: number;
  }): AuditEventInput =>
    meteringEvent(
      'dunning.exhausted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'DunningSchedule',
        targetId: p.scheduleId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { status: 'RETRYING' },
        newValue: { status: 'EXHAUSTED', attempt: p.attempt },
      },
    ),

  /** A PAYMENT_SUCCEEDED recovered an open dunning schedule. */
  dunningRecovered: (p: {
    organizationId: string;
    correlationId: string;
    scheduleId: string;
  }): AuditEventInput =>
    meteringEvent(
      'dunning.recovered',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'DunningSchedule',
        targetId: p.scheduleId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { status: 'RETRYING' },
        newValue: { status: 'RECOVERED' },
      },
    ),

  /** An org redeemed a coupon (idempotent per org; a double-redeem is refused before this). */
  couponRedeemed: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    redemptionId: string;
    code: string;
  }): AuditEventInput =>
    meteringEvent(
      'coupon.redeemed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'CouponRedemption',
        targetId: p.redemptionId,
        correlationId: p.correlationId,
      },
      { newValue: { code: p.code } },
    ),
} as const;

export type MeteringEventConstructors = typeof MeteringEvents;
