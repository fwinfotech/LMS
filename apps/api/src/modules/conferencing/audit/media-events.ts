import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T016 — typed media (audio/video session) audit-event constructors (feature
 * 004, research R10 / data-model.md "Control / Media Audit Event"). Mirrors
 * lobby-events.ts: parameter shapes structurally EXCLUDE tokens/secrets and any
 * PII beyond the claimed display name. Every event flows through the existing
 * AuditRecorder port (the recorded Article XIV exception inherited from 001).
 *
 * Only the four TRUST-RELEVANT control actions are audited: credential issuance,
 * media-access refusal, the host-authoritative mode change, and a denied mode
 * change. Routine self-state (mute/camera/audio-first/layout/noise) and token
 * renewals are telemetry, NOT audit (C8).
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

/** The media actor: a member account, an anonymous guest, or the system. */
export type MediaActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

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

function mediaEvent(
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

export const MediaEvents = {
  /**
   * A short-lived role-scoped media credential was minted for an admitted
   * participant (FR-024). Carries the participantRole in newValue — NEVER the
   * token, NEVER PII beyond the claimed display name.
   */
  credentialIssued: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      participantRole: string;
    } & Ctx,
  ): AuditEventInput =>
    mediaEvent(
      'media.credential_issued',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { participantRole: p.participantRole } },
    ),

  /**
   * A media-access mint was refused (default-deny). The refusal reason —
   * not_admitted / capacity / meeting_ended — is in newValue (FR-024/SC-009).
   */
  accessRefused: (
    p: {
      actor: MediaActor;
      meetingId: string;
      reason: 'not_admitted' | 'capacity' | 'meeting_ended';
    } & Ctx,
  ): AuditEventInput =>
    mediaEvent(
      'media.access_refused',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /**
   * The host changed the room mode (FR-021/FR-023). Records the previous mode in
   * oldValue and the new mode in newValue, attributed to the acting host.
   */
  modeChanged: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      previousMode: string;
      newMode: string;
    } & Ctx,
  ): AuditEventInput =>
    mediaEvent(
      'media.mode_changed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { oldValue: { mode: p.previousMode }, newValue: { mode: p.newMode } },
    ),

  /**
   * A non-host attempted a mode change and was denied (default-deny, FR-022).
   * Records the attempted mode in newValue, attributed to the actor.
   */
  modeChangeDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      attemptedMode: string;
    } & Ctx,
  ): AuditEventInput =>
    mediaEvent(
      'media.mode_change_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { attemptedMode: p.attemptedMode, reason: 'not_host' } },
    ),
} as const;

export type MediaEventConstructors = typeof MediaEvents;
