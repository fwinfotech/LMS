import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  BreakoutRoom,
  BreakoutSession,
  MediaSession,
  PrismaClient,
} from '@repo/database';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import { BreakoutMembershipService } from './breakout-membership.service.js';
import { BreakoutPolicyReader } from './breakout-policy.reader.js';
import {
  BreakoutService,
  notFound,
  notOpen,
  roomClosed,
} from './breakout.service.js';
import type { BreakoutPrincipal } from './breakout.service.js';
import { computeEvenDistribution, type Placement } from './breakout.resolvers.js';
import { toBreakoutMovedPayload, toBreakoutState } from './breakout.mappers.js';
import type { AutoAssignResultDto } from './dto/breakout.dto.js';

/**
 * T053 — auto-assign (US5): the host distributes the session's connected non-host
 * participants across the open rooms in one action — EVEN (round-robin) or a SUPPLIED
 * grouping — producing the SAME membership + credential model as manual assignment
 * (it reuses BreakoutMembershipService.placeMembership). A later manual move (US2)
 * overrides a placement (the row is last-write). NO conditional/self-selection
 * surface (V2). Raw PrismaClient org-claim scoping.
 */
@Injectable()
export class BreakoutAutoAssignService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly base: BreakoutService,
    private readonly membership: BreakoutMembershipService,
    private readonly policy: BreakoutPolicyReader,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  async autoAssign(input: {
    sessionToken: string;
    meetingId: string;
    strategy?: 'EVEN';
    groups?: { roomId: string; participantIds: string[] }[];
    correlationId: string;
  }): Promise<AutoAssignResultDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.base.requireHost(principal, {
      attemptedAction: 'auto_assign',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });

    // Exactly one strategy must be present (the DTO validates, this is defense-in-depth).
    const hasEven = input.strategy === 'EVEN';
    const hasGroups = input.groups !== undefined;
    if (hasEven === hasGroups) {
      throw validationFailed('Exactly one of strategy or groups must be provided');
    }

    const session = await this.base.findSession(principal);
    if (session === null) throw notOpen();
    const breakout = await this.base.requireOpenBreakout(principal, session.id);

    const placements = hasEven
      ? await this.evenPlacements(principal, breakout)
      : await this.suppliedPlacements(principal, breakout, input.groups ?? []);

    await this.applyPlacements(principal, session, breakout, placements);

    await this.audit.record(
      BreakoutEvents.autoAssigned({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        breakoutSessionId: breakout.id,
        placements,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'AUTO_ASSIGNED',
      correlationId: input.correlationId,
      newValue: {
        placements: placements.map((p) => ({
          participantId: p.participantId,
          roomId: p.roomId,
        })),
      },
    });
    await this.base.publishState(principal, breakout, session.id);

    const inheritedPolicy = await this.policy.readInheritedPolicy({
      meetingId: principal.meetingId,
      organizationId: principal.organizationId,
      mediaSessionId: session.id,
    });
    const rooms = await this.base.roomsWithCounts(principal.organizationId, breakout.id);
    const memberships = await this.base.activeMemberships(principal.organizationId, breakout.id);
    const now = new Date();
    const state = toBreakoutState({
      session: breakout,
      meetingId: principal.meetingId,
      rooms,
      memberships,
      inheritedPolicy,
      now,
    });
    return { ...state, placements };
  }

  /** Even round-robin over the connected non-host participants and the open rooms. */
  private async evenPlacements(
    principal: BreakoutPrincipal,
    breakout: BreakoutSession,
  ): Promise<Placement[]> {
    const participants = await this.connectedNonHostParticipants(principal);
    const openRooms = await this.openRooms(principal, breakout.id);
    return computeEvenDistribution(
      participants.map((p) => p.id),
      openRooms.map((r) => r.id),
    );
  }

  /** The supplied grouping: each named participant placed in the named OPEN room. */
  private async suppliedPlacements(
    principal: BreakoutPrincipal,
    breakout: BreakoutSession,
    groups: { roomId: string; participantIds: string[] }[],
  ): Promise<Placement[]> {
    const openRooms = await this.openRooms(principal, breakout.id);
    const openRoomIds = new Set(openRooms.map((r) => r.id));
    const placements: Placement[] = [];
    for (const group of groups) {
      if (!openRoomIds.has(group.roomId)) {
        // A supplied room must be an OPEN room in this session (else 409).
        const exists = await this.prisma.breakoutRoom.findFirst({
          where: {
            organizationId: principal.organizationId,
            id: group.roomId,
            breakoutSessionId: breakout.id,
          },
          select: { id: true },
        });
        if (exists === null) throw notFound();
        throw roomClosed();
      }
      for (const participantId of group.participantIds) {
        placements.push({ participantId, roomId: group.roomId });
      }
    }
    return placements;
  }

  /** Apply each placement via the SHARED membership write + mint (the same as manual). */
  private async applyPlacements(
    principal: BreakoutPrincipal,
    session: MediaSession,
    breakout: BreakoutSession,
    placements: Placement[],
  ): Promise<void> {
    for (const placement of placements) {
      const room = await this.membership.requireOpenRoom(
        principal,
        breakout.id,
        placement.roomId,
      );
      const target = await this.membership.requireParticipant(
        principal,
        session.id,
        placement.participantId,
      );
      await this.membership.placeMembership({
        principal,
        session,
        breakout,
        target,
        room,
        role: 'MEMBER',
      });
      this.realtime.breakoutMoved(
        principal.meetingId,
        [target.resolvedIdentityKey],
        toBreakoutMovedPayload({
          meetingId: principal.meetingId,
          breakoutSessionId: breakout.id,
          roomId: room.id,
          roomName: room.name,
          role: 'MEMBER',
          reason: 'assigned',
        }),
      );
    }
  }

  /** The connected non-host participants on the media plane (the 004 roster). */
  private async connectedNonHostParticipants(
    principal: BreakoutPrincipal,
  ): Promise<{ id: string }[]> {
    const session = await this.base.findSession(principal);
    if (session === null) return [];
    return this.prisma.participantMediaState.findMany({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        participantRole: { not: 'HOST' },
        connectionState: { in: ['CONNECTING', 'CONNECTED', 'RECONNECTING'] },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
  }

  private async openRooms(
    principal: BreakoutPrincipal,
    breakoutSessionId: string,
  ): Promise<BreakoutRoom[]> {
    return this.prisma.breakoutRoom.findMany({
      where: {
        organizationId: principal.organizationId,
        breakoutSessionId,
        status: 'OPEN',
      },
      orderBy: { sequence: 'asc' },
    });
  }
}

function validationFailed(message: string): AppException {
  return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', message);
}
