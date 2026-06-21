import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import {
  BreakoutService,
  notFound,
  notOpen,
  observeNotPermitted,
} from './breakout.service.js';
import type { BreakoutPrincipal } from './breakout.service.js';
import {
  BreakoutMembershipService,
  type ResolvedParticipant,
} from './breakout-membership.service.js';
import { toBreakoutMovedPayload } from './breakout.mappers.js';
import type { MyBreakoutPlacementDto } from './dto/breakout.dto.js';

/**
 * T047 — the VISIBLE host/assistant observe-join (US4). The observe is authorized
 * default-deny (FR-016): the caller is a host (always) OR an assistant WITH the 001
 * observe permission (the OBSERVER media role) — else 403
 * BREAKOUT_OBSERVE_NOT_PERMITTED + breakout.action_denied recorded. A success writes
 * a ROSTER-VISIBLE OBSERVER BreakoutMembership row (never a hidden flag), mints the
 * target-room credential, records breakout.observer_joined, and publishes the
 * deltas. The observer LEAVES by calling POST …/move (the move path emits
 * observer_left when the moved row's role was OBSERVER). Raw PrismaClient scoping.
 */
@Injectable()
export class BreakoutObserverService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly base: BreakoutService,
    private readonly membership: BreakoutMembershipService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  async observe(input: {
    sessionToken: string;
    meetingId: string;
    roomId: string;
    correlationId: string;
  }): Promise<MyBreakoutPlacementDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.base.findSession(principal);
    if (session === null) throw notOpen();

    // Authorize the observe (default-deny, FR-016): host always; assistant with the
    // 001 observe permission (the OBSERVER media role); else 403 + recorded.
    const permitted = await this.canObserve(principal, session.id);
    if (!permitted) {
      await this.base.recordDenied(
        principal,
        {
          attemptedAction: 'observe',
          targetType: 'BreakoutRoom',
          targetId: input.roomId,
          correlationId: input.correlationId,
        },
        'not_permitted',
        'BREAKOUT_OBSERVE_NOT_PERMITTED',
      );
      throw observeNotPermitted();
    }

    const breakout = await this.base.requireOpenBreakout(principal, session.id);
    const room = await this.membership.requireOpenRoom(principal, breakout.id, input.roomId);

    const target = await this.resolveSelfParticipant(principal, session.id);
    await this.membership.placeMembership({
      principal,
      session,
      breakout,
      target,
      room,
      role: 'OBSERVER',
    });

    await this.audit.record(
      BreakoutEvents.observerJoined({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        participantId: target.participantId,
        targetRoomId: room.id,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'OBSERVER_JOINED',
      targetParticipantId: target.participantId,
      targetResolvedIdentityKey: target.resolvedIdentityKey,
      targetRoomId: room.id,
      correlationId: input.correlationId,
      newValue: { roomId: room.id },
    });

    // The observer learns their placement; the members get a roster update so they
    // see the observer appear (presence is visible, never hidden).
    this.realtime.breakoutMoved(
      principal.meetingId,
      [target.resolvedIdentityKey],
      toBreakoutMovedPayload({
        meetingId: principal.meetingId,
        breakoutSessionId: breakout.id,
        roomId: room.id,
        roomName: room.name,
        role: 'OBSERVER',
        reason: 'observer_joined',
      }),
    );
    await this.base.publishState(principal, breakout, session.id);

    return this.membership.myPlacement({
      sessionToken: input.sessionToken,
      meetingId: input.meetingId,
    });
  }

  /** A host token may always observe; an assistant (OBSERVER media role) may observe. */
  private async canObserve(
    principal: BreakoutPrincipal,
    mediaSessionId: string,
  ): Promise<boolean> {
    if (principal.isHostToken) return true;
    const row = await this.prisma.participantMediaState.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
      select: { participantRole: true },
    });
    // An assistant is modeled as the OBSERVER media role (the 006 convention).
    return row?.participantRole === 'OBSERVER';
  }

  /** Resolve the caller's OWN ParticipantMediaState (the observer's roster identity). */
  private async resolveSelfParticipant(
    principal: BreakoutPrincipal,
    mediaSessionId: string,
  ): Promise<ResolvedParticipant> {
    const row = await this.prisma.participantMediaState.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
    });
    if (row !== null) {
      return {
        resolvedIdentityKey: row.resolvedIdentityKey,
        participantId: row.id,
        accountId: row.accountId,
        guestIdentityId: row.guestIdentityId,
        displayName: row.displayName,
        participantRole: row.participantRole,
      };
    }
    // A host who has not joined the media plane still observes — use the token identity.
    return {
      resolvedIdentityKey: principal.resolvedIdentityKey,
      participantId: principal.resolvedIdentityKey,
      accountId: principal.accountId,
      guestIdentityId: principal.guestIdentityId,
      displayName: principal.claimedDisplayName,
      participantRole: 'OBSERVER',
    };
  }
}
