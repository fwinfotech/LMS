import type { AuditEventInput } from '@repo/shared';

/**
 * T017 — typed lobby/admission audit-event constructors (feature 003,
 * data-model.md "Audit event catalog"). Mirrors meeting-events.ts: parameter
 * shapes structurally EXCLUDE tokens/secrets and any PII beyond the claimed
 * display name + reason. Every event flows through the existing AuditRecorder
 * port (R9, the recorded Article XIV exception inherited from 001).
 *
 * Each constructor stamps `organizationId` explicitly (lobby state is always
 * org-scoped) so events land in the org history regardless of the actor's
 * membership lookup. AUTO_RULE admissions carry `actorType: 'SYSTEM'` + the
 * matched rule id — never a human, never a token.
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

/** The lobby actor: a member account, an anonymous guest, or the system. */
export type LobbyActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

function actorFields(
  actor: LobbyActor,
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

function lobbyEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: LobbyActor;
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

export const LobbyEvents = {
  /** A new arrival is held in the waiting room (FR-001). */
  arrivalWaiting: (
    p: { actor: LobbyActor; arrivalId: string; inviteStatus: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.arrival_waiting',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { newValue: { state: 'WAITING', inviteStatus: p.inviteStatus } },
    ),

  /** A host/assistant manually admitted a waiting arrival (FR-007). */
  admitted: (
    p: {
      actorAccountId: string;
      arrivalId: string;
      decisionKind: string;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.admitted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'WAITING' },
        newValue: { state: 'ADMITTED', decisionKind: p.decisionKind },
      },
    ),

  /** An auto-admit rule matched — SYSTEM actor, the matched rule recorded (FR-029). */
  autoAdmitted: (
    p: { arrivalId: string; matchedRuleId: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.auto_admitted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'WAITING' },
        newValue: {
          state: 'ADMITTED',
          decisionKind: 'AUTO_RULE',
          actorType: 'SYSTEM',
          matchedRuleId: p.matchedRuleId,
        },
      },
    ),

  /** A host/assistant denied a waiting arrival (FR-008). */
  denied: (
    p: {
      actorAccountId: string;
      arrivalId: string;
      reason?: string | undefined;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.denied',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'WAITING' },
        newValue: {
          state: 'DENIED',
          ...(p.reason !== undefined ? { reason: p.reason } : {}),
        },
      },
    ),

  /** A previously-admitted participant reconnected within the window (FR-023). */
  readmitted: (
    p: { actor: LobbyActor; arrivalId: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.readmitted',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'ADMITTED', dropped: true },
        newValue: { state: 'ADMITTED', readmission: true },
      },
    ),

  /** An arrival abandoned the waiting room or was swept idle (FR-005). */
  left: (
    p: { actor: LobbyActor; arrivalId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.left',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { oldValue: { state: 'WAITING' }, newValue: { state: 'LEFT', reason: p.reason } },
    ),

  /** A host locked the room (FR-014). */
  roomLocked: (
    p: { actorAccountId: string; roomId: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.room_locked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyRoom',
        targetId: p.roomId,
        correlationId: p.correlationId,
      },
      { oldValue: { locked: false }, newValue: { locked: true } },
    ),

  /** A host unlocked the room (FR-014). */
  roomUnlocked: (
    p: { actorAccountId: string; roomId: string } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.room_unlocked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyRoom',
        targetId: p.roomId,
        correlationId: p.correlationId,
      },
      { oldValue: { locked: true }, newValue: { locked: false } },
    ),

  /** Auto-admit rule create/update/delete (FR-016). */
  policyUpdated: (
    p: {
      actorAccountId: string;
      ruleId: string;
      oldValue?: Record<string, unknown> | undefined;
      newValue?: Record<string, unknown> | undefined;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.policy_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'AutoAdmitRule',
        targetId: p.ruleId,
        correlationId: p.correlationId,
      },
      {
        ...(p.oldValue !== undefined ? { oldValue: p.oldValue } : {}),
        ...(p.newValue !== undefined ? { newValue: p.newValue } : {}),
      },
    ),

  /** A pre-screening grant was issued to an assistant (FR-019b). */
  prescreenGranted: (
    p: {
      actorAccountId: string;
      grantId: string;
      assistantAccountId: string;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.prescreen_granted',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'PreScreeningGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { newValue: { assistantAccountId: p.assistantAccountId } },
    ),

  /** A pre-screening grant was revoked — authority ends immediately (FR-025a). */
  prescreenRevoked: (
    p: {
      actorAccountId: string;
      grantId: string;
      assistantAccountId: string;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.prescreen_revoked',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'PreScreeningGrant',
        targetId: p.grantId,
        correlationId: p.correlationId,
      },
      { oldValue: { assistantAccountId: p.assistantAccountId, revoked: false }, newValue: { revoked: true } },
    ),

  /** A granted assistant acted on the queue: admit/deny/flag (FR-019b). */
  prescreenAction: (
    p: {
      actorAccountId: string;
      arrivalId: string;
      subtype: 'admit' | 'deny' | 'flag';
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.prescreen_action',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { newValue: { subtype: p.subtype } },
    ),

  /** A host overrode an assistant's decision — host wins (FR-025/SC-008). */
  hostOverride: (
    p: {
      actorAccountId: string;
      arrivalId: string;
      supersededDecision: Record<string, unknown>;
      outcome: Record<string, unknown>;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.host_override',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'LobbyArrival',
        targetId: p.arrivalId,
        correlationId: p.correlationId,
      },
      { oldValue: p.supersededDecision, newValue: p.outcome },
    ),

  /** A default-deny / out-of-role write attempt was refused — recorded (FR-031/SC-010-AS5). */
  actionDenied: (
    p: {
      actor: LobbyActor;
      targetType: 'LobbyArrival' | 'LobbyRoom';
      targetId: string;
      attempted: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    lobbyEvent(
      'lobby.action_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: p.targetType,
        targetId: p.targetId,
        correlationId: p.correlationId,
      },
      { newValue: { attempted: p.attempted, reason: p.reason } },
    ),
} as const;

export type LobbyEventConstructors = typeof LobbyEvents;
