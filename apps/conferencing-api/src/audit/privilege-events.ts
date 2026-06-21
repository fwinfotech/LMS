import type { AuditEventInput } from '@repo/conferencing-domain';

import type { MediaActor } from './media-events.js';

/**
 * Feature 030 — typed privilege/seal audit-event constructors (spec FR-007). Mirrors
 * recording-events.ts / identity-verification-events.ts: parameter shapes structurally
 * EXCLUDE the privilege label free text (an i18n key at most), any recording content,
 * and any party name — only ids, mediaSessionId/meetingId, status, and a PII-free
 * reason CODE (FR-007/SC). Every event flows through the existing AuditRecorder port
 * (the live 009 hash-chained store).
 *
 * Targets: a `MediaSession` for marked / mark_closed / mark_denied / resolved_on_end /
 * redaction_failed (the privilege span is room-scoped); a `SealedSession` for sealed /
 * unsealed / seal_access_denied.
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

function privilegeEvent(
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

export const PrivilegeEvents = {
  /** A host opened a privilege interval on a live session (host → MediaSession). intervalId in newValue. */
  marked: (
    p: { actor: MediaActor; mediaSessionId: string; intervalId: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.marked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { intervalId: p.intervalId } },
    ),

  /** The host closed (mark-stop) an open interval (host → MediaSession). intervalId in newValue. */
  markClosed: (
    p: { actor: MediaActor; mediaSessionId: string; intervalId: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.mark_closed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { intervalId: p.intervalId } },
    ),

  /** A non-host mark attempt was refused (default-deny; participant/guest → MediaSession). reason code in newValue. */
  markDenied: (
    p: { actor: MediaActor; mediaSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.mark_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, attemptedAction: 'mark' } },
    ),

  /** An OPEN interval was server-authoritatively closed on session-end (SYSTEM → MediaSession). */
  resolvedOnEnd: (p: { mediaSessionId: string; intervalId: string } & Ctx): AuditEventInput =>
    privilegeEvent(
      'privilege.resolved_on_end',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { intervalId: p.intervalId, reason: 'session_ended' } },
    ),

  /** The deferred byte-level redaction port reported a failure (SYSTEM → MediaSession) — never silent. */
  redactionFailed: (
    p: { mediaSessionId: string; intervalId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.redaction_failed',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { intervalId: p.intervalId, reason: p.reason } },
    ),

  /** A host sealed a session (host → SealedSession). */
  sealed: (
    p: { actor: MediaActor; sealedSessionId: string; mediaSessionId: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.sealed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'SealedSession',
        targetId: p.sealedSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { mediaSessionId: p.mediaSessionId, status: 'SEALED' } },
    ),

  /** A host unsealed a session (host → SealedSession). */
  unsealed: (
    p: { actor: MediaActor; sealedSessionId: string; mediaSessionId: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.unsealed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'SealedSession',
        targetId: p.sealedSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { mediaSessionId: p.mediaSessionId, status: 'UNSEALED' } },
    ),

  /** A non-host non-admin sealed-session read was refused (default-deny; caller → SealedSession). reason code in newValue. */
  sealAccessDenied: (
    p: { actor: MediaActor; sealedSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    privilegeEvent(
      'privilege.seal_access_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'SealedSession',
        targetId: p.sealedSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),
} as const;

export type PrivilegeEventConstructors = typeof PrivilegeEvents;
