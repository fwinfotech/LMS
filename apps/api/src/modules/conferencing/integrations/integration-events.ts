import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T012 — typed integration audit-event constructors (feature 019, FR-024).
 * Mirrors billing-events.ts / admin-events.ts: parameter shapes carry FACTS /
 * ids / references / before-after (changed fields only) — NEVER a credential
 * secret, signing secret, or token (FR-010/FR-027). Only a `credentialId`/
 * `keyId`/subscription-id reference is ever placed in a record. Every event
 * flows through the UNCHANGED `AuditRecorder.record(event, tx)` (the live 009
 * hash-chained store) in the SAME transaction as the state change — no unaudited
 * path, no parallel store. They consume the `integration.*` action strings the
 * shared `INTEGRATION_ACTIONS` catalog defines (registered in the recorder
 * allow-list) — they do not re-declare them.
 *
 * Actor: ACCOUNT = an owner/admin-driven write; SYSTEM = the dispatch sweeper's
 * delivery outcomes + an inbound rejection on the @Public boundary.
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function integrationEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string | null;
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

export const IntegrationEvents = {
  /** A machine credential issued (Owner/Admin → MachineCredential). NO secret. */
  credentialIssued: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    credentialId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.credential_issued',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MachineCredential',
        targetId: p.credentialId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /** A credential scope narrowed (Owner/Admin → MachineCredential). before/after, NO secret. */
  credentialScopeSet: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    credentialId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.credential_scope_set',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MachineCredential',
        targetId: p.credentialId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A credential rotated (the old row → ROTATED; a new row minted). NO secret. */
  credentialRotated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    credentialId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.credential_rotated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MachineCredential',
        targetId: p.credentialId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'ACTIVE' }, newValue: p.newValue },
    ),

  /** A credential revoked (immediate default-deny). */
  credentialRevoked: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    credentialId: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.credential_revoked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MachineCredential',
        targetId: p.credentialId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'REVOKED' } },
    ),

  /**
   * A public-API access denial by a machine credential (the matrix invariant /
   * out-of-scope attempt). The acting credential id is the target.
   */
  accessDenied: (p: {
    organizationId: string;
    correlationId: string;
    credentialId: string;
    attempted: string;
    reason: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.access_denied',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'MachineCredential',
        targetId: p.credentialId,
        correlationId: p.correlationId,
      },
      { newValue: { attempted: p.attempted, reason: p.reason } },
    ),

  /** A webhook subscription created. url redacted to host; eventTypes; NO secret. */
  webhookSubscriptionCreated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    subscriptionId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_subscription_created',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'WebhookSubscription',
        targetId: p.subscriptionId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /** A webhook subscription updated (enable/disable/url/eventTypes). before/after. */
  webhookSubscriptionUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    subscriptionId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_subscription_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'WebhookSubscription',
        targetId: p.subscriptionId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** A webhook subscription deleted (soft-tombstoned). */
  webhookSubscriptionDeleted: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    subscriptionId: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_subscription_deleted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'WebhookSubscription',
        targetId: p.subscriptionId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'DELETED' } },
    ),

  /** A delivery succeeded (2xx). SYSTEM (the dispatch sweeper). */
  webhookDeliverySucceeded: (p: {
    organizationId: string;
    correlationId: string;
    deliveryId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_delivery_succeeded',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'WebhookDelivery',
        targetId: p.deliveryId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /** A delivery failed (bound reached). SYSTEM. */
  webhookDeliveryFailed: (p: {
    organizationId: string;
    correlationId: string;
    deliveryId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_delivery_failed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'WebhookDelivery',
        targetId: p.deliveryId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /** A delivery replayed (a new delivery minted from a source). */
  webhookDeliveryReplayed: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    deliveryId: string;
    replayOfDeliveryId: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.webhook_delivery_replayed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'WebhookDelivery',
        targetId: p.deliveryId,
        correlationId: p.correlationId,
      },
      { newValue: { replayOfDeliveryId: p.replayOfDeliveryId } },
    ),

  /** A calendar connected (Owner/Admin → CalendarConnection). */
  calendarConnected: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
    provider: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.calendar_connected',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'CalendarConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      { newValue: { provider: p.provider, status: 'CONNECTED' } },
    ),

  /** A calendar disconnected. */
  calendarDisconnected: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.calendar_disconnected',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'CalendarConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'CONNECTED' }, newValue: { status: 'DISCONNECTED' } },
    ),

  /** A meeting reconciled to/from the external calendar (SYSTEM-driven fan-out). */
  calendarReconciled: (p: {
    organizationId: string;
    correlationId: string;
    mappingId: string;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    integrationEvent(
      'integration.calendar_reconciled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'CalendarSyncMapping',
        targetId: p.mappingId,
        correlationId: p.correlationId,
      },
      { newValue: p.newValue },
    ),

  /**
   * An inbound third-party payload rejected (bad signature / malformed / ignored).
   * Recorded org-less when the connection cannot be resolved.
   */
  inboundRejected: (p: {
    organizationId: string | null;
    correlationId: string;
    connectionId: string;
    reason: string;
  }): AuditEventInput =>
    integrationEvent(
      'integration.inbound_rejected',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'CalendarConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      { organizationId: p.organizationId, newValue: { reason: p.reason } },
    ),
} as const;

export type IntegrationEventConstructors = typeof IntegrationEvents;
