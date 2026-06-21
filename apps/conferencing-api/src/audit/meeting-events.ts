import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T016 — typed meeting/scheduling audit-event constructors (feature 002,
 * data-model.md "Audit event catalog"). Mirrors identity-access-events.ts:
 * the parameter shapes structurally EXCLUDE tokens/urls/secrets (FR-043) —
 * e.g. `joinlink.issued` carries only role/scope/validUntil, never the token.
 * Every event flows through the existing AuditRecorder port (R13).
 *
 * Each constructor stamps `organizationId` explicitly (meetings are always
 * org-scoped) so events land in the org history regardless of the actor's
 * membership lookup.
 */

interface Ctx {
  correlationId: string;
}

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function meetingEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: Actor;
    targetType: string;
    targetId: string;
  } & Ctx,
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...(p.actor.actorType === 'ACCOUNT'
      ? { actorType: 'ACCOUNT' as const, actorAccountId: p.actor.actorAccountId }
      : { actorType: 'SYSTEM' as const }),
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const MeetingEvents = {
  // --- Meeting lifecycle (FR-001..FR-005, FR-023..FR-024) -------------------
  meetingCreated: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      type: string;
      title: string;
      timezone: string;
      hostAccountId: string;
      templateId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.created',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          type: p.type,
          title: p.title,
          timezone: p.timezone,
          hostAccountId: p.hostAccountId,
          templateId: p.templateId,
        },
      },
    ),

  meetingUpdated: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  meetingRescheduled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      targetType?: 'Meeting' | 'MeetingOccurrence';
      targetId?: string;
      oldStartsAt: Date;
      newStartsAt: Date;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.rescheduled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: p.targetType ?? 'Meeting',
        targetId: p.targetId ?? p.meetingId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { startsAt: p.oldStartsAt.toISOString() },
        newValue: { startsAt: p.newStartsAt.toISOString() },
      },
    ),

  meetingCancelled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      oldStatus: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.cancelled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { status: p.oldStatus },
        newValue: { status: 'CANCELLED' },
      },
    ),

  meetingStarted: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.started',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'STARTED' } },
    ),

  meetingEnded: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'meeting.ended',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'ENDED' } },
    ),

  // --- Occurrence lifecycle (FR-013..FR-016) --------------------------------
  occurrenceUpdated: (
    p: {
      organizationId: string;
      actorAccountId: string;
      occurrenceId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'occurrence.updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingOccurrence',
        targetId: p.occurrenceId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  occurrenceRescheduled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      occurrenceId: string;
      oldStartsAt: Date;
      newStartsAt: Date;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'occurrence.rescheduled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingOccurrence',
        targetId: p.occurrenceId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { startsAt: p.oldStartsAt.toISOString() },
        newValue: { startsAt: p.newStartsAt.toISOString() },
      },
    ),

  occurrenceSkipped: (
    p: {
      organizationId: string;
      actorAccountId: string;
      occurrenceId: string;
      oldStatus: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'occurrence.skipped',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingOccurrence',
        targetId: p.occurrenceId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: p.oldStatus }, newValue: { status: 'SKIPPED' } },
    ),

  occurrenceCancelled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      occurrenceId: string;
      oldStatus: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'occurrence.cancelled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingOccurrence',
        targetId: p.occurrenceId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: p.oldStatus }, newValue: { status: 'CANCELLED' } },
    ),

  // --- Series (FR-015, FR-016) ----------------------------------------------
  seriesUpdated: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'series.updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  seriesCancelled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      meetingId: string;
      cancelledOccurrences: number;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'series.cancelled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { status: 'SCHEDULED' },
        newValue: {
          status: 'CANCELLED',
          cancelledOccurrences: p.cancelledOccurrences,
        },
      },
    ),

  // --- Join links (FR-017..FR-023) — NEVER the token (FR-043) ---------------
  joinLinkIssued: (
    p: {
      organizationId: string;
      actorAccountId: string;
      joinLinkId: string;
      role: string;
      scope: 'meeting' | 'occurrence';
      occurrenceId: string | null;
      validUntil: Date;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'joinlink.issued',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          role: p.role,
          scope: p.scope,
          occurrenceId: p.occurrenceId,
          validUntil: p.validUntil.toISOString(),
        },
      },
    ),

  joinLinkRevoked: (
    p: {
      organizationId: string;
      actorAccountId: string;
      joinLinkId: string;
      revokedAt: Date;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'joinlink.revoked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { revokedAt: null },
        newValue: { revokedAt: p.revokedAt.toISOString() },
      },
    ),

  // --- Reminders (FR-035..FR-038) — fired by the sweeper (SYSTEM) -----------
  reminderScheduled: (
    p: {
      organizationId: string;
      actorAccountId: string;
      reminderId: string;
      offsetMinutes: number;
      dueAt: Date;
      channel: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'reminder.scheduled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'ReminderScheduleEntry',
        targetId: p.reminderId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          offsetMinutes: p.offsetMinutes,
          dueAt: p.dueAt.toISOString(),
          channel: p.channel,
        },
      },
    ),

  /** Fired by the ReminderSweeper (SYSTEM actor) — exactly-once (SC-009). */
  reminderFired: (
    p: {
      organizationId: string;
      reminderId: string;
      firedAt: Date;
      stale: boolean;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'reminder.fired',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ReminderScheduleEntry',
        targetId: p.reminderId,
        correlationId: p.correlationId,
      },
      { newValue: { firedAt: p.firedAt.toISOString(), stale: p.stale } },
    ),

  /** Skipped at config time (past) or by the sweeper (occurrence passed). */
  reminderSkipped: (
    p: {
      organizationId: string;
      actor: Actor;
      reminderId: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'reminder.skipped',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ReminderScheduleEntry',
        targetId: p.reminderId,
        correlationId: p.correlationId,
      },
      { newValue: { state: 'SKIPPED', reason: p.reason } },
    ),

  // --- Delegation (FR-027) --------------------------------------------------
  delegationGranted: (
    p: {
      organizationId: string;
      actorAccountId: string;
      delegationId: string;
      hostAccountId: string;
      assistantAccountId: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'delegation.granted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingDelegation',
        targetId: p.delegationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          hostAccountId: p.hostAccountId,
          assistantAccountId: p.assistantAccountId,
        },
      },
    ),

  delegationRevoked: (
    p: {
      organizationId: string;
      actorAccountId: string;
      delegationId: string;
      hostAccountId: string;
      assistantAccountId: string;
    } & Ctx,
  ): AuditEventInput =>
    meetingEvent(
      'delegation.revoked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'MeetingDelegation',
        targetId: p.delegationId,
        correlationId: p.correlationId,
      },
      {
        oldValue: {
          hostAccountId: p.hostAccountId,
          assistantAccountId: p.assistantAccountId,
        },
      },
    ),
} as const;

export type MeetingEventConstructors = typeof MeetingEvents;
