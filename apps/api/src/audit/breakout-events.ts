import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * T014 — typed breakout audit-event constructors (feature 007, US1–US8 /
 * data-model.md BreakoutEventType + contracts/errors.md "Audit linkage"). Mirrors
 * screen-share-events.ts / chat-events.ts: parameter shapes structurally EXCLUDE
 * tokens/secrets and store NO media/chat content and NO breakout body — only ids,
 * types, room/timer before-after (FR-018). Every event flows through the existing
 * AuditRecorder port (the recorded Article XIV exception inherited from 001).
 *
 * The meeting/session is the target for lifecycle/timer/return-all/auto-assign
 * actions; the participant is the target for assign/move/observer events; the room
 * is the target for room-created. A timer-driven auto-return uses actor=SYSTEM
 * (FR-021); every denied control attempt uses breakout.action_denied (default-deny,
 * FR-004). There is deliberately NO `breakout.read` constructor — a self-read is
 * history-shaped, not trust-relevant (the 004/006 convention).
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

function breakoutEvent(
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

export const BreakoutEvents = {
  /** The host opened breakouts (host → meeting/session). roomCount rides newValue. */
  opened: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      breakoutSessionId: string;
      roomCount: number;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.opened',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { breakoutSessionId: p.breakoutSessionId, roomCount: p.roomCount } },
    ),

  /** A breakout room was created + named (host → room). name rides newValue. */
  roomCreated: (
    p: { actor: MediaActor; roomId: string; name: string } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.room_created',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutRoom',
        targetId: p.roomId,
        correlationId: p.correlationId,
      },
      { newValue: { name: p.name } },
    ),

  /** A participant was assigned to a breakout (host → participant). targetRoomId rides newValue. */
  assigned: (
    p: {
      actor: MediaActor;
      participantId: string;
      targetRoomId: string;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.assigned',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutMembership',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      { newValue: { roomId: p.targetRoomId } },
    ),

  /** A participant moved room→room (host → participant). source/target ride old/new. */
  moved: (
    p: {
      actor: MediaActor;
      participantId: string;
      sourceRoomId: string | null;
      targetRoomId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.moved',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutMembership',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { roomId: p.sourceRoomId },
        newValue: { roomId: p.targetRoomId },
      },
    ),

  /** Every member returned to main (host OR SYSTEM → session). reason+count ride newValue. */
  returnedAll: (
    p: {
      actor: MediaActor;
      breakoutSessionId: string;
      reason: string;
      returnedCount: number;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.returned_all',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason, returnedCount: p.returnedCount } },
    ),

  /** Breakouts ended (host OR SYSTEM → session). reason rides newValue. */
  closed: (
    p: { actor: MediaActor; breakoutSessionId: string; reason: string } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.closed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: p.reason } },
    ),

  /** Participants auto-distributed (host → session). placement ids ride newValue. */
  autoAssigned: (
    p: {
      actor: MediaActor;
      breakoutSessionId: string;
      placements: readonly { participantId: string; roomId: string }[];
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.auto_assigned',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          placements: p.placements.map((x) => ({
            participantId: x.participantId,
            roomId: x.roomId,
          })),
        },
      },
    ),

  /** A time limit was set (host → session). endsAt rides newValue. */
  timerSet: (
    p: {
      actor: MediaActor;
      breakoutSessionId: string;
      endsAt: string | null;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.timer_set',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { endsAt: p.endsAt } },
    ),

  /** The host extended the timer (host → session). old→new endsAt ride old/new. */
  timerExtended: (
    p: {
      actor: MediaActor;
      breakoutSessionId: string;
      previousEndsAt: string | null;
      endsAt: string;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.timer_extended',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { endsAt: p.previousEndsAt },
        newValue: { endsAt: p.endsAt },
      },
    ),

  /** The server timer fired → auto-return (SYSTEM → session). */
  timerExpired: (
    p: { breakoutSessionId: string } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.timer_expired',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'BreakoutSession',
        targetId: p.breakoutSessionId,
        correlationId: p.correlationId,
      },
      {},
    ),

  /** A host/assistant explicitly (visibly) joined a breakout (actor → participant). */
  observerJoined: (
    p: {
      actor: MediaActor;
      participantId: string;
      targetRoomId: string;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.observer_joined',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutMembership',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      { newValue: { roomId: p.targetRoomId } },
    ),

  /** A host/assistant left a breakout (actor → participant). source room rides oldValue. */
  observerLeft: (
    p: {
      actor: MediaActor;
      participantId: string;
      sourceRoomId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.observer_left',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'BreakoutMembership',
        targetId: p.participantId,
        correlationId: p.correlationId,
      },
      { oldValue: { roomId: p.sourceRoomId } },
    ),

  /** A non-permitted breakout control was blocked (default-deny). attempt+reason in newValue. */
  actionDenied: (
    p: {
      actor: MediaActor;
      targetType: string;
      targetId: string;
      attemptedAction: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    breakoutEvent(
      'breakout.action_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: p.targetType,
        targetId: p.targetId,
        correlationId: p.correlationId,
      },
      { newValue: { attemptedAction: p.attemptedAction, reason: p.reason } },
    ),
} as const;

export type BreakoutEventConstructors = typeof BreakoutEvents;
