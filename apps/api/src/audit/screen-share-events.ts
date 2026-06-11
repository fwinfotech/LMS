import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * T012 — typed screen-share audit-event constructors (feature 005, US7 /
 * data-model.md ScreenShareEvent + contracts/errors.md "Audit linkage"). Mirrors
 * media-events.ts: parameter shapes structurally EXCLUDE tokens/secrets and store
 * NO shared content (only the content TYPE) and no PII beyond the claimed display
 * name. Every event flows through the existing AuditRecorder port (the recorded
 * Article XIV exception inherited from 001).
 *
 * The room is the target for room-level actions (start/stop/takeover/policy/
 * spotlight/request and the default-deny denials); a participant is the target for
 * the per-participant permission grant/revoke. The content TYPE rides newValue on
 * a start/takeover; before/after ride oldValue/newValue on policy/spotlight
 * changes; a denial carries the attempted action + reason in newValue.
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

function shareEvent(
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

export const ScreenShareEvents = {
  /** A share began (presenter → room). The content TYPE rides newValue — never content. */
  started: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      contentType: string;
      shareEventId: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { contentType: p.contentType, shareEventId: p.shareEventId } },
    ),

  /** A share ended (presenter/host/system → room). endReason rides newValue. */
  stopped: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      endReason: string;
      shareEventId: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.stopped',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { endReason: p.endReason, shareEventId: p.shareEventId } },
    ),

  /** A start took over a prior active share (host → room). The replaced id rides newValue. */
  takenOver: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      contentType: string;
      shareEventId: string;
      replacedShareEventId: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.taken_over',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          contentType: p.contentType,
          shareEventId: p.shareEventId,
          replacedShareEventId: p.replacedShareEventId,
        },
      },
    ),

  /** A non-authorized participant requested to share (requester → room). */
  requested: (
    p: { actor: MediaActor; mediaSessionId: string; shareEventId: string } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.requested',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { shareEventId: p.shareEventId } },
    ),

  /** A host granted a request (host → requester participant). */
  requestGranted: (
    p: {
      actor: MediaActor;
      participantId: string;
      shareEventId: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.request_granted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      { newValue: { shareEventId: p.shareEventId } },
    ),

  /** A host denied a request (host → requester participant). */
  requestDenied: (
    p: {
      actor: MediaActor;
      participantId: string;
      shareEventId: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.request_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      { newValue: { shareEventId: p.shareEventId } },
    ),

  /** The requester withdrew a pending request (requester → room). */
  requestCancelled: (
    p: { actor: MediaActor; mediaSessionId: string; shareEventId: string } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.request_cancelled',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { shareEventId: p.shareEventId } },
    ),

  /** Host granted a participant standing share permission (host → participant). */
  permissionGranted: (
    p: { actor: MediaActor; participantId: string } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.permission_granted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
    ),

  /** Host revoked a participant's share permission (host → participant). */
  permissionRevoked: (
    p: { actor: MediaActor; participantId: string } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.permission_revoked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'ParticipantMediaState',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
    ),

  /** Host changed the general permission mode (host → room). before/after in old/new. */
  policyChanged: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      previousMode: string;
      newMode: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.policy_changed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { permissionMode: p.previousMode },
        newValue: { permissionMode: p.newMode },
      },
    ),

  /** Host set/cleared the room spotlight (host → room). before/after in old/new. */
  spotlightChanged: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      previousParticipantId: string | null;
      newParticipantId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.spotlight_changed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { spotlightParticipantId: p.previousParticipantId },
        newValue: { spotlightParticipantId: p.newParticipantId },
      },
    ),

  /** An unauthorized share-start was blocked (default-deny). reason rides newValue. */
  startDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.start_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'start' } },
    ),

  /** A non-host spotlight attempt was blocked (default-deny). attempt rides newValue. */
  spotlightDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      attemptedParticipantId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.spotlight_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          reason: 'not_host',
          attemptedAction: 'spotlight',
          attemptedParticipantId: p.attemptedParticipantId,
        },
      },
    ),

  /** A non-host permission/request-decision attempt was blocked (default-deny). */
  permissionDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      attemptedAction: string;
    } & Ctx,
  ): AuditEventInput =>
    shareEvent(
      'screen_share.permission_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'not_host', attemptedAction: p.attemptedAction } },
    ),
} as const;

export type ScreenShareEventConstructors = typeof ScreenShareEvents;
