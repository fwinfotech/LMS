import type { AuditEventInput } from '@repo/shared';

/**
 * Feature 028 — typed PII-free meeting-access audit-event constructors (spec
 * FR-007). Mirrors lobby-events.ts / moderation-events.ts: every parameter shape
 * structurally EXCLUDES the passcode, the raw join token, and the re-proof secret —
 * the builders carry only ids / labels / before-after state. Every event flows
 * through the unchanged AuditRecorder (the live 009 hash-chained store).
 *
 * The actor is a member account (the host/owner/admin who set the passcode / created
 * the binding / promoted a co-host), a guest (a reconnecting guest's re-proof), or
 * the system. Each constructor stamps `organizationId` explicitly (access state is
 * always org-scoped) so events land in the org history regardless of the actor's
 * membership lookup.
 */

/** The meeting-access actor: a member account, an anonymous guest, or the system. */
export type MeetingAccessActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

function actorFields(
  actor: MeetingAccessActor,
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

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function event(
  action: AuditEventInput['action'],
  p: {
    organizationId: string | null;
    actor: MeetingAccessActor;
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

export const MeetingAccessEvents = {
  // --- US1: passcode -------------------------------------------------------

  /** A host set the per-meeting passcode (FR-001). PII-free: the raw passcode is NEVER recorded. */
  passcodeSet: (
    p: { actor: MeetingAccessActor; meetingId: string; passcodeId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.passcode_set',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingPasscode',
        targetId: p.passcodeId,
        correlationId: p.correlationId,
      },
      { newValue: { meetingId: p.meetingId, state: 'ACTIVE' } },
    ),

  /** A host rotated the passcode — the prior hash is superseded (FR-001). */
  passcodeRotated: (
    p: { actor: MeetingAccessActor; meetingId: string; passcodeId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.passcode_rotated',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingPasscode',
        targetId: p.passcodeId,
        correlationId: p.correlationId,
      },
      { oldValue: { state: 'ACTIVE' }, newValue: { meetingId: p.meetingId, state: 'ROTATED' } },
    ),

  /** A host revoked the passcode — the gate is removed (FR-001). */
  passcodeRevoked: (
    p: { actor: MeetingAccessActor; meetingId: string; passcodeId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.passcode_revoked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingPasscode',
        targetId: p.passcodeId,
        correlationId: p.correlationId,
      },
      { oldValue: { state: 'ACTIVE' }, newValue: { meetingId: p.meetingId, state: 'REVOKED' } },
    ),

  /** A join attempt presented a wrong/missing passcode — refused (FR-002, default-deny). */
  passcodeRefused: (
    p: {
      organizationId: string | null;
      correlationId: string;
      actor: MeetingAccessActor;
      joinLinkId: string;
      reason: string;
    },
  ): AuditEventInput =>
    event(
      'meeting_access.passcode_refused',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  // --- US2: link binding ---------------------------------------------------

  /** A bound join link was issued for one invitee (FR-003). */
  bindingCreated: (
    p: {
      actor: MeetingAccessActor;
      inviteeId: string;
      joinLinkId: string;
      meetingId: string;
    } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.binding_created',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingInvitee',
        targetId: p.inviteeId,
        correlationId: p.correlationId,
      },
      { newValue: { joinLinkId: p.joinLinkId, meetingId: p.meetingId } },
    ),

  /** The first redeeming identity consumed the binding (FR-003 compare-and-set). */
  bindingConsumed: (
    p: { actor: MeetingAccessActor; joinLinkId: string; inviteeId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.binding_consumed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      { newValue: { inviteeId: p.inviteeId, consumed: true } },
    ),

  /** A SECOND distinct identity on a bound link was refused (FR-003, anti-impostor). */
  bindingViolation: (
    p: { actor: MeetingAccessActor; joinLinkId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.binding_violation',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'second_identity_refused' } },
    ),

  // --- US3: reconnect re-proof --------------------------------------------

  /** A reconnecting guest was asked to re-prove before the fast-path re-admits (FR-004). */
  reproofRequired: (
    p: { actor: MeetingAccessActor; joinLinkId: string; arrivalId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.reproof_required',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { newValue: { joinLinkId: p.joinLinkId } },
    ),

  /** A reconnecting guest re-proved and was re-admitted (FR-004, exactly-once). */
  reproofSucceeded: (
    p: {
      actor: MeetingAccessActor;
      joinLinkId: string;
      arrivalId: string;
      idempotent: boolean;
    } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.reproof_succeeded',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { newValue: { joinLinkId: p.joinLinkId, idempotent: p.idempotent } },
    ),

  /** A reconnecting guest failed re-proof — refused (FR-004, no bypass). */
  reproofRefused: (
    p: { actor: MeetingAccessActor; joinLinkId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.reproof_refused',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'JoinLink',
        targetId: p.joinLinkId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  // --- US4: co-host / host transfer ---------------------------------------

  /** The primary host promoted a participant to co-host (FR-005, append-only CO_HOST grant). */
  hostGrantPromoted: (
    p: { actor: MeetingAccessActor; grantId: string; meetingId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.host_grant_promoted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingHostGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { newValue: { meetingId: p.meetingId, grantType: 'CO_HOST' } },
    ),

  /** The primary host transferred primary host (FR-005, PRIMARY_TRANSFER supersedes the prior host). */
  hostGrantTransferred: (
    p: {
      actor: MeetingAccessActor;
      grantId: string;
      meetingId: string;
      supersededGrantId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.host_grant_transferred',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingHostGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          meetingId: p.meetingId,
          grantType: 'PRIMARY_TRANSFER',
          supersededGrantId: p.supersededGrantId,
        },
      },
    ),

  /** A non-host attempted to promote/transfer — refused (FR-005, default-deny). */
  hostGrantDenied: (
    p: { actor: MeetingAccessActor; meetingId: string; attempted: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.host_grant_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { attempted: p.attempted, reason: 'not_primary_host' } },
    ),

  /** Re-transferring an already-superseded grant — refused (FR-005, 409 invalid transition). */
  hostGrantConflict: (
    p: { actor: MeetingAccessActor; grantId: string; meetingId: string } & Ctx,
  ): AuditEventInput =>
    event(
      'meeting_access.host_grant_conflict',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingHostGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { newValue: { meetingId: p.meetingId, reason: 'grant_already_superseded' } },
    ),
} as const;

export type MeetingAccessEventConstructors = typeof MeetingAccessEvents;
