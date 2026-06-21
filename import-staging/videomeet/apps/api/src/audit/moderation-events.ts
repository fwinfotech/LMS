import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * Feature 027 — typed in-meeting-moderation audit-event constructors (spec
 * FR-006). Mirrors screen-share-events.ts: parameter shapes structurally EXCLUDE
 * tokens/secrets and carry FACTS / ids / category / reason / before-after state
 * ONLY. The abuse-report free-text `note` is the only PII field on AbuseReport and
 * is NEVER a parameter here — it is omitted STRUCTURALLY (the recorder's
 * FORBIDDEN_KEY scrub does NOT catch a 'note' key, so it must never be passed in).
 * Message content is never recorded. Every event flows through the existing
 * AuditRecorder port (the recorded Article XIV exception inherited from 001).
 *
 * The TARGET is the moderated participant (force-mute/unmute/eject), the hand-raise
 * request (hand_*), the abuse report (abuse_*), or the meeting (action_denied —
 * the default-deny refusal carries the attempted action + reason in newValue).
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: MediaActor,
): Pick<AuditEventInput, 'actorType' | 'actorAccountId' | 'actorGuestId'> {
  switch (actor.actorType) {
    case 'ACCOUNT':
      return { actorType: 'ACCOUNT', actorAccountId: actor.actorAccountId };
    case 'GUEST':
      return { actorType: 'GUEST', actorGuestId: actor.actorGuestId };
    case 'SYSTEM':
      return { actorType: 'SYSTEM' };
  }
}

function moderationEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: MediaActor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const ModerationEvents = {
  /** A host/assistant force-muted a participant (moderator → participant). */
  forceMuted: (
    p: { actor: MediaActor; participantId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.force_muted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
    ),

  /** A host/assistant lifted a force-mute (moderator → participant). */
  unmuted: (
    p: { actor: MediaActor; participantId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.unmuted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
    ),

  /** A host/assistant ejected a participant (moderator → participant). */
  ejected: (
    p: { actor: MediaActor; participantId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.ejected',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
    ),

  /** A participant raised their hand (raiser → hand-raise request). */
  handRaised: (
    p: { actor: MediaActor; handRaiseId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.hand_raised',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'HandRaiseRequest',
        targetId: p.handRaiseId,
        correlationId: p.correlationId,
      },
    ),

  /** A host/assistant acknowledged a raise (moderator → hand-raise request). */
  handAcknowledged: (
    p: { actor: MediaActor; handRaiseId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.hand_acknowledged',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'HandRaiseRequest',
        targetId: p.handRaiseId,
        correlationId: p.correlationId,
      },
    ),

  /** A host/assistant dismissed a raise (moderator → hand-raise request). */
  handDismissed: (
    p: { actor: MediaActor; handRaiseId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.hand_dismissed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'HandRaiseRequest',
        targetId: p.handRaiseId,
        correlationId: p.correlationId,
      },
    ),

  /** The raiser lowered their own hand (raiser → hand-raise request). */
  handLowered: (
    p: { actor: MediaActor; handRaiseId: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.hand_lowered',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'HandRaiseRequest',
        targetId: p.handRaiseId,
        correlationId: p.correlationId,
      },
    ),

  /**
   * A participant filed an abuse report (reporter → report). The category rides
   * newValue; the free-text NOTE is NEVER recorded (PII, FR-006).
   */
  abuseReported: (
    p: { actor: MediaActor; reportId: string; category: string } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.abuse_reported',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'AbuseReport',
        targetId: p.reportId,
        correlationId: p.correlationId,
      },
      { newValue: { category: p.category } },
    ),

  /** Staff started reviewing a report (reviewer → report). before/after state. */
  abuseReviewStarted: (
    p: {
      actor: MediaActor;
      reportId: string;
      previousState: string;
    } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.abuse_review_started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'AbuseReport',
        targetId: p.reportId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { reportState: p.previousState },
        newValue: { reportState: 'REVIEWING' },
      },
    ),

  /** Staff resolved a report (reviewer → report). before/after state. */
  abuseResolved: (
    p: {
      actor: MediaActor;
      reportId: string;
      previousState: string;
    } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.abuse_resolved',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'AbuseReport',
        targetId: p.reportId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { reportState: p.previousState },
        newValue: { reportState: 'RESOLVED' },
      },
    ),

  /** Staff dismissed a report (reviewer → report). before/after state. */
  abuseDismissed: (
    p: {
      actor: MediaActor;
      reportId: string;
      previousState: string;
    } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.abuse_dismissed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'AbuseReport',
        targetId: p.reportId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { reportState: p.previousState },
        newValue: { reportState: 'DISMISSED' },
      },
    ),

  /**
   * A non-host/non-assistant moderate attempt was refused (default-deny, FR-001).
   * The attempted action + reason ride newValue (NEVER content).
   */
  actionDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      attemptedAction: string;
    } & Ctx,
  ): AuditEventInput =>
    moderationEvent(
      'moderation.action_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'not_permitted', attemptedAction: p.attemptedAction } },
    ),
} as const;

export type ModerationEventConstructors = typeof ModerationEvents;
