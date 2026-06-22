import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T022 — typed constructors for the six notification.* audit events (data-model
 * §6). Mirrors billing-events.ts / admin-events.ts: bodies carry ids/kind/reason/
 * before-after ONLY — NEVER the recipient address or the rendered subject/body
 * (PII-minimized, the file/recording-events precedent). Every event flows through
 * the UNCHANGED AuditRecorder (the live 009 hash-chained store). The per-send
 * ordinary reminder is delivery-log evidence, NOT an audit event.
 *
 * Server-driven sends (sweeper/webhook-fired) use actorType SYSTEM; config writes
 * (template/lead-time) use actorType ACCOUNT (the authoring Admin).
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function notificationEvent(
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

export const NotificationEvents = {
  /** A notable send rendered + recorded (would-send). newValue carries kind/channel only. */
  sent: (p: {
    organizationId: string;
    notificationLogId: string;
    kind: string;
    channel: string;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.sent',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'NotificationLog',
        targetId: p.notificationLogId,
        correlationId: p.correlationId,
      },
      { newValue: { kind: p.kind, channel: p.channel } },
    ),

  /** A send suppressed (preference / stale / missing-template) + a PII-light reason. */
  suppressed: (p: {
    organizationId: string;
    notificationLogId: string;
    kind: string;
    reason: string;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.suppressed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'NotificationLog',
        targetId: p.notificationLogId,
        correlationId: p.correlationId,
      },
      { newValue: { kind: p.kind, reason: p.reason, status: 'SUPPRESSED' } },
    ),

  /** A pending reminder invalidated by cancel/reschedule (the notice side). */
  invalidated: (p: {
    organizationId: string;
    meetingId: string;
    kind: string;
    reason: string;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.invalidated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { kind: p.kind, reason: p.reason } },
    ),

  /** A provider webhook reconciled a bounce/failure. */
  bounced: (p: {
    organizationId: string;
    notificationLogId: string;
    status: string;
    reason: string | null;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.bounced',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'NotificationLog',
        targetId: p.notificationLogId,
        correlationId: p.correlationId,
      },
      { newValue: { status: p.status, reason: p.reason } },
    ),

  /** An Admin authored/edited (or reverted) a template. */
  templateUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    templateKey: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown> | null;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.template_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'NotificationTemplate',
        targetId: p.templateKey,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /**
   * Feature 025 — an Admin captured/updated a recipient's mobile contact + opted a channel IN.
   * PII-FREE: the payload carries the channel(s) + the PII-minimized contactRef ONLY — NEVER
   * the phone number (the file/recording-events precedent). targetType RecipientContact.
   */
  contactOptedIn: (p: {
    organizationId: string;
    actorAccountId: string;
    contactId: string;
    channels: readonly string[];
    contactRef: string;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.contact_opted_in',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'RecipientContact',
        targetId: p.contactId,
        correlationId: p.correlationId,
      },
      { newValue: { channels: [...p.channels], contactRef: p.contactRef } },
    ),

  /**
   * Feature 025 — an Admin withdrew a recipient's opt-in on one or more channels. PII-FREE:
   * channel(s) + contactRef ONLY — NEVER the phone number. Subsequent sends on a withdrawn
   * channel are recorded SUPPRESSED 'no_opted_in_contact' (never silently dropped, FR-006).
   */
  contactOptedOut: (p: {
    organizationId: string;
    actorAccountId: string;
    contactId: string;
    channels: readonly string[];
    contactRef: string;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.contact_opted_out',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'RecipientContact',
        targetId: p.contactId,
        correlationId: p.correlationId,
      },
      { newValue: { channels: [...p.channels], contactRef: p.contactRef } },
    ),

  /** An Admin changed the org reminder lead-time set. */
  leadTimeUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
    correlationId: string;
  }): AuditEventInput =>
    notificationEvent(
      'notification.lead_time_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'OrgMeetingDefaults',
        targetId: p.organizationId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),
} as const;

export type NotificationEventConstructors = typeof NotificationEvents;
