import type { AuditEventInput } from '@repo/shared';

/**
 * T016 — typed billing audit-event constructors (feature 015, FR-027). Mirrors
 * admin-events.ts / template-events.ts: parameter shapes carry FACTS / ids /
 * before-after (changed fields only) — NEVER a card number, payment-method
 * token, processor secret, or raw amount in a redaction-forbidden field
 * (FR-018/SC-007). Every event flows through the UNCHANGED
 * `AuditRecorder.record(event, tx)` (the live 009 hash-chained store) in the
 * SAME transaction as the commercial write, so there is no unaudited path and
 * no parallel store. They consume the `subscription.*` / `seat.*` / `addon.*` /
 * `payment.*` / `period.*` action strings the shared `BILLING_ACTIONS` catalog
 * defines (registered in the recorder allow-list) — they do not re-declare them.
 *
 * Server-driven transitions (the BillingTrialSweeper convert/lapse/rollover/
 * expire, and webhook-applied effects) use `actorType: 'SYSTEM'` (the "system"
 * actor); owner/finance writes use `actorType: 'ACCOUNT'`.
 */

type Actor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'SYSTEM' };

function billingEvent(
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

export const BillingEvents = {
  /** A plan change (Owner → Subscription). old/new carry { planKey }. */
  planChanged: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'subscription.plan_changed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Subscription',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** Trial converted to paid (server-decided). */
  trialConverted: (p: {
    organizationId: string;
    correlationId: string;
  }): AuditEventInput =>
    billingEvent(
      'subscription.trial_converted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Subscription',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'TRIALING' }, newValue: { status: 'ACTIVE' } },
    ),

  /** Trial lapsed (no plan/payment at trial end, server-decided). */
  trialLapsed: (p: {
    organizationId: string;
    correlationId: string;
  }): AuditEventInput =>
    billingEvent(
      'subscription.trial_lapsed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Subscription',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'TRIALING' }, newValue: { status: 'LAPSED' } },
    ),

  /** A billing period rolled over (server-decided). new carries the period bounds. */
  periodRolledOver: (p: {
    organizationId: string;
    correlationId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'period.rolled_over',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Subscription',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /** The base seat count changed (Owner → Subscription). old/new carry { seats }. */
  seatCountChanged: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'seat.count_changed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Subscription',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A temporary seat grant placed (Owner → SeatGrant). */
  seatGrantPlaced: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    grantId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'seat.grant_placed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'SeatGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * A seat grant ended — revoked by an owner (ACCOUNT) or expired by the sweeper
   * (SYSTEM). new carries { status }.
   */
  seatGrantExpired: (p: {
    organizationId: string;
    actor: Actor;
    correlationId: string;
    grantId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'seat.grant_expired',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'SeatGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'ACTIVE' }, newValue: p.newValue },
    ),

  /** An add-on enabled (Owner → SubscriptionAddOn). */
  addOnEnabled: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    addOnKey: string;
  }): AuditEventInput =>
    billingEvent(
      'addon.enabled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'AddOn',
        targetId: p.addOnKey,
        correlationId: p.correlationId,
      },
      { newValue: { addOnKey: p.addOnKey, status: 'ENABLED' } },
    ),

  /** An add-on disabled (Owner → SubscriptionAddOn). */
  addOnDisabled: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    addOnKey: string;
  }): AuditEventInput =>
    billingEvent(
      'addon.disabled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'AddOn',
        targetId: p.addOnKey,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'ENABLED' }, newValue: { addOnKey: p.addOnKey, status: 'DISABLED' } },
    ),

  /** An inbound payment event applied (server-decided). new carries facts/ids only. */
  paymentEventApplied: (p: {
    organizationId: string;
    correlationId: string;
    eventId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    billingEvent(
      'payment.event_applied',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ProcessedWebhookEvent',
        targetId: p.eventId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * An inbound payment event rejected (stale/unmappable). For an unmappable event
   * the org is unknown, so it is recorded org-less (organizationId: null).
   */
  paymentEventRejected: (p: {
    organizationId: string | null;
    correlationId: string;
    eventId: string;
    reason: string;
  }): AuditEventInput =>
    billingEvent(
      'payment.event_rejected',
      {
        organizationId: p.organizationId ?? '',
        actor: { actorType: 'SYSTEM' },
        targetType: 'ProcessedWebhookEvent',
        targetId: p.eventId,
        correlationId: p.correlationId,
      },
      {
        organizationId: p.organizationId,
        newValue: { reason: p.reason },
      },
    ),
} as const;

export type BillingEventConstructors = typeof BillingEvents;
