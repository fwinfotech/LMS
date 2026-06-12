import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  BreakoutMembership,
  BreakoutRoom,
  BreakoutSession,
  MediaSession,
  PrismaClient,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import { BreakoutPolicyReader } from './breakout-policy.reader.js';
import {
  BREAKOUT_CHAT_SCOPE_PORT,
  type BreakoutChatScopePort,
} from './breakout-chat-scope.port.js';
import {
  toBreakoutRoom,
  toBreakoutState,
  toBreakoutStateDelta,
  type RoomWithCount,
} from './breakout.mappers.js';
import type {
  BreakoutRoomDto,
  BreakoutStateDto,
} from './dto/breakout.dto.js';

/** A verified breakout principal resolved from a guest_session/meeting_host token (R6). */
export interface BreakoutPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  guestIdentityId: string | null;
  claimedDisplayName: string;
  isHostToken: boolean;
  auditActor: MediaActor;
}

const MIN_ROOMS = 2;

/**
 * T027 — the breakout lifecycle service (US1) + the shared principal/session
 * resolution + ensure helpers + the SINGLE default-deny authorization gate
 * (`requireHost`) every control reuses. Owns the PUBLIC breakout path: verifies the
 * 002 `guest_session`/`meeting_host` token IN-HANDLER (R6) and scopes by the
 * token's `org` claim via the RAW PrismaClient (never TenantPrismaService — guests
 * have no @OrgScoped request, the 004/005/006 split). open/create-room are
 * host-only; `getState` is available to any entitled participant (membership-scoped).
 */
@Injectable()
export class BreakoutService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    private readonly policy: BreakoutPolicyReader,
    @Inject(BREAKOUT_CHAT_SCOPE_PORT)
    readonly chatScope: BreakoutChatScopePort,
  ) {}

  /**
   * Open breakouts: requireHost, require a LIVE MediaSession, require >= 2 rooms,
   * reject if a session is already OPEN, create the BreakoutSession + rooms (parent-
   * namespaced roomName, 0-based sequence), optionally seed the timer, record the
   * audit + BreakoutEvent rows, publish a breakoutState delta, return the state.
   */
  async openBreakouts(input: {
    sessionToken: string;
    meetingId: string;
    rooms: { name: string }[];
    timer?: { durationSec: number };
    closingWarningSec: number;
    correlationId: string;
  }): Promise<BreakoutStateDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireHost(principal, {
      attemptedAction: 'open',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });
    const session = await this.requireLiveSession(principal);

    if (input.rooms.length < MIN_ROOMS) throw tooFewRooms();

    const existingOpen = await this.prisma.breakoutSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        status: 'OPEN',
      },
    });
    if (existingOpen !== null) throw alreadyOpen();

    const now = new Date();
    const timerColumns = this.computeTimerColumns(input.timer, input.closingWarningSec, now);

    const breakout = await this.prisma.breakoutSession.create({
      data: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        status: 'OPEN',
        openedByAccountId: principal.accountId ?? 'system',
        openedAt: now,
        ...timerColumns,
      },
    });

    const createdRooms: BreakoutRoom[] = [];
    for (let i = 0; i < input.rooms.length; i += 1) {
      const roomInput = input.rooms[i];
      if (roomInput === undefined) continue;
      const room = await this.prisma.breakoutRoom.create({
        data: {
          organizationId: principal.organizationId,
          breakoutSessionId: breakout.id,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
          name: roomInput.name,
          roomName: `${session.roomName}__brk_${breakout.id}_${i}`,
          createdByAccountId: principal.accountId ?? 'system',
          sequence: i,
        },
      });
      createdRooms.push(room);
    }

    await this.audit.record(
      BreakoutEvents.opened({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        breakoutSessionId: breakout.id,
        roomCount: createdRooms.length,
        correlationId: input.correlationId,
      }),
    );
    await this.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'OPENED',
      correlationId: input.correlationId,
      newValue: { roomCount: createdRooms.length },
    });
    for (const room of createdRooms) {
      await this.audit.record(
        BreakoutEvents.roomCreated({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          roomId: room.id,
          name: room.name,
          correlationId: input.correlationId,
        }),
      );
      await this.appendEvent({
        principal,
        breakoutSessionId: breakout.id,
        mediaSessionId: session.id,
        eventType: 'ROOM_CREATED',
        targetRoomId: room.id,
        correlationId: input.correlationId,
        newValue: { name: room.name },
      });
    }

    const inheritedPolicy = await this.policy.readInheritedPolicy({
      meetingId: principal.meetingId,
      organizationId: principal.organizationId,
      mediaSessionId: session.id,
    });
    const roomsWithCount: RoomWithCount[] = createdRooms.map((room) => ({
      room,
      memberCount: 0,
    }));
    this.realtime.breakoutState(
      principal.meetingId,
      toBreakoutStateDelta({
        meetingId: principal.meetingId,
        session: breakout,
        rooms: roomsWithCount,
        memberships: [],
        now,
      }),
    );

    return toBreakoutState({
      session: breakout,
      meetingId: principal.meetingId,
      rooms: roomsWithCount,
      memberships: [],
      inheritedPolicy,
      now,
    });
  }

  /** Create an additional room on an OPEN session (host-only). */
  async createRoom(input: {
    sessionToken: string;
    meetingId: string;
    name: string;
    correlationId: string;
  }): Promise<BreakoutRoomDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireHost(principal, {
      attemptedAction: 'create_room',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });
    const session = await this.findSession(principal);
    if (session === null) throw notOpen();
    const breakout = await this.requireOpenBreakout(principal, session.id);

    const count = await this.prisma.breakoutRoom.count({
      where: { organizationId: principal.organizationId, breakoutSessionId: breakout.id },
    });
    const room = await this.prisma.breakoutRoom.create({
      data: {
        organizationId: principal.organizationId,
        breakoutSessionId: breakout.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        name: input.name,
        roomName: `${session.roomName}__brk_${breakout.id}_${count}`,
        createdByAccountId: principal.accountId ?? 'system',
        sequence: count,
      },
    });

    await this.audit.record(
      BreakoutEvents.roomCreated({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        roomId: room.id,
        name: room.name,
        correlationId: input.correlationId,
      }),
    );
    await this.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'ROOM_CREATED',
      targetRoomId: room.id,
      correlationId: input.correlationId,
      newValue: { name: room.name },
    });
    await this.publishState(principal, breakout, session.id);

    return toBreakoutRoom(room, 0);
  }

  /**
   * Read the breakout state. A host sees rooms + the full membership map + timer; a
   * participant sees rooms (names + counts) + timer + inheritedPolicy but NOT the
   * membership map (their own placement is GET …/me). When no session is OPEN
   * returns a CLOSED/never-opened state.
   */
  async getState(input: {
    sessionToken: string;
    meetingId: string;
  }): Promise<BreakoutStateDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireMeeting(principal);
    const session = await this.findSession(principal);
    const now = new Date();
    const inheritedPolicy =
      session !== null
        ? await this.policy.readInheritedPolicy({
            meetingId: principal.meetingId,
            organizationId: principal.organizationId,
            mediaSessionId: session.id,
          })
        : { recordingActive: false, consentRequired: false, sharePermissionMode: 'HOST_ONLY' as const };

    const breakout =
      session !== null
        ? await this.prisma.breakoutSession.findFirst({
            where: {
              organizationId: principal.organizationId,
              mediaSessionId: session.id,
              status: 'OPEN',
            },
          })
        : null;

    if (breakout === null) {
      return toBreakoutState({
        session: null,
        meetingId: principal.meetingId,
        rooms: [],
        memberships: null,
        inheritedPolicy,
        now,
      });
    }

    const rooms = await this.roomsWithCounts(principal.organizationId, breakout.id);
    const memberships = principal.isHostToken
      ? await this.activeMemberships(principal.organizationId, breakout.id)
      : null;

    return toBreakoutState({
      session: breakout,
      meetingId: principal.meetingId,
      rooms,
      memberships,
      inheritedPolicy,
      now,
    });
  }

  // --- shared helpers reused by sibling breakout services ---------------------

  /** Resolve a `guest_session` or `meeting_host` token to a breakout principal (R6). */
  async resolvePrincipal(token: string): Promise<BreakoutPrincipal> {
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity === null || identity.organizationId !== guest.org) {
        throw invalidToken();
      }
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      return {
        organizationId: guest.org,
        meetingId,
        occurrenceId: occurrenceRefOrNull(guest.meetingRef, meetingId),
        resolvedIdentityKey: `guest:${identity.id}`,
        accountId: null,
        guestIdentityId: identity.id,
        claimedDisplayName: identity.displayName,
        isHostToken: false,
        auditActor: { actorType: 'GUEST', actorGuestId: identity.id },
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      const account = await this.prisma.account.findUnique({
        where: { id: meeting.hostAccountId },
      });
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        guestIdentityId: null,
        claimedDisplayName: account?.displayName ?? 'Host',
        isHostToken: true,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
      };
    }

    throw invalidToken();
  }

  /**
   * The SINGLE default-deny authorization gate (FR-004): the caller must be a host
   * token, else record breakout.action_denied + a BreakoutEvent ACTION_DENIED and
   * throw 403 BREAKOUT_NOT_PERMITTED. Every host-only control reuses this.
   */
  async requireHost(
    principal: BreakoutPrincipal,
    ctx: {
      attemptedAction: string;
      targetType: string;
      targetId: string;
      correlationId: string;
    },
  ): Promise<void> {
    if (principal.isHostToken) return;
    await this.recordDenied(principal, ctx, 'not_host');
    throw notPermitted();
  }

  /** Record a denied control attempt (audit + a best-effort BreakoutEvent if a session exists). */
  async recordDenied(
    principal: BreakoutPrincipal,
    ctx: {
      attemptedAction: string;
      targetType: string;
      targetId: string;
      correlationId: string;
    },
    reason: string,
    code: 'BREAKOUT_NOT_PERMITTED' | 'BREAKOUT_OBSERVE_NOT_PERMITTED' = 'BREAKOUT_NOT_PERMITTED',
  ): Promise<void> {
    void code;
    await this.audit.record(
      BreakoutEvents.actionDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        targetType: ctx.targetType,
        targetId: ctx.targetId,
        attemptedAction: ctx.attemptedAction,
        reason,
        correlationId: ctx.correlationId,
      }),
    );
    const session = await this.findSession(principal);
    if (session === null) return;
    const breakout = await this.prisma.breakoutSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
        status: 'OPEN',
      },
      select: { id: true },
    });
    if (breakout === null) return;
    await this.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'ACTION_DENIED',
      correlationId: ctx.correlationId,
      newValue: { attemptedAction: ctx.attemptedAction, reason },
    });
  }

  /** Append a BreakoutEvent (the 013 timeline-feeding record; PII-free, no content). */
  async appendEvent(input: {
    principal: BreakoutPrincipal;
    breakoutSessionId: string;
    mediaSessionId: string;
    eventType:
      | 'OPENED'
      | 'CLOSED'
      | 'ROOM_CREATED'
      | 'ASSIGNED'
      | 'MOVED'
      | 'RETURNED_ALL'
      | 'AUTO_ASSIGNED'
      | 'TIMER_SET'
      | 'TIMER_EXTENDED'
      | 'TIMER_EXPIRED'
      | 'OBSERVER_JOINED'
      | 'OBSERVER_LEFT'
      | 'ACTION_DENIED';
    targetParticipantId?: string | null;
    targetResolvedIdentityKey?: string | null;
    sourceRoomId?: string | null;
    targetRoomId?: string | null;
    previousValue?: Prisma.InputJsonValue;
    newValue?: Prisma.InputJsonValue;
    correlationId: string;
  }): Promise<void> {
    const { principal } = input;
    await this.prisma.breakoutEvent.create({
      data: {
        organizationId: principal.organizationId,
        breakoutSessionId: input.breakoutSessionId,
        mediaSessionId: input.mediaSessionId,
        meetingId: principal.meetingId,
        eventType: input.eventType,
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        targetParticipantId: input.targetParticipantId ?? null,
        targetResolvedIdentityKey: input.targetResolvedIdentityKey ?? null,
        sourceRoomId: input.sourceRoomId ?? null,
        targetRoomId: input.targetRoomId ?? null,
        ...(input.previousValue !== undefined ? { previousValue: input.previousValue } : {}),
        ...(input.newValue !== undefined ? { newValue: input.newValue } : {}),
        correlationId: input.correlationId,
      },
    });
  }

  /** The active MediaSession for the principal's meeting (occurrence-scoped if set). */
  async findSession(principal: BreakoutPrincipal): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  /** Require a LIVE MediaSession (else 409 — the room is not active). */
  async requireLiveSession(principal: BreakoutPrincipal): Promise<MediaSession> {
    await this.requireMeeting(principal);
    const session = await this.findSession(principal);
    if (session === null || session.endedAt !== null) throw mediaSessionNotActive();
    return session;
  }

  /** The meeting must exist + not be terminal (409 MEETING_ENDED/CANCELLED). */
  async requireMeeting(principal: BreakoutPrincipal): Promise<void> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    if (meeting.status === 'CANCELLED') throw meetingCancelled();
    if (meeting.status === 'ENDED') throw meetingEnded();
  }

  /** Require an OPEN BreakoutSession for the room (else 409 BREAKOUT_NOT_OPEN). */
  async requireOpenBreakout(
    principal: BreakoutPrincipal,
    mediaSessionId: string,
  ): Promise<BreakoutSession> {
    const breakout = await this.prisma.breakoutSession.findFirst({
      where: { organizationId: principal.organizationId, mediaSessionId, status: 'OPEN' },
    });
    if (breakout === null) throw notOpen();
    return breakout;
  }

  /** Rooms with their current MEMBER+OBSERVER counts, ordered by sequence. */
  async roomsWithCounts(
    organizationId: string,
    breakoutSessionId: string,
  ): Promise<RoomWithCount[]> {
    const rooms = await this.prisma.breakoutRoom.findMany({
      where: { organizationId, breakoutSessionId },
      orderBy: { sequence: 'asc' },
    });
    const result: RoomWithCount[] = [];
    for (const room of rooms) {
      const memberCount = await this.prisma.breakoutMembership.count({
        where: { organizationId, breakoutSessionId, roomId: room.id, leftAt: null },
      });
      result.push({ room, memberCount });
    }
    return result;
  }

  /** All active (not-left) memberships for the session (the host map). */
  async activeMemberships(
    organizationId: string,
    breakoutSessionId: string,
  ): Promise<BreakoutMembership[]> {
    return this.prisma.breakoutMembership.findMany({
      where: { organizationId, breakoutSessionId, leftAt: null },
    });
  }

  /** Publish a breakoutState delta (the layout + the staff membership map). */
  async publishState(
    principal: BreakoutPrincipal,
    breakout: BreakoutSession,
    mediaSessionId: string,
  ): Promise<void> {
    const rooms = await this.roomsWithCounts(principal.organizationId, breakout.id);
    const memberships = await this.activeMemberships(principal.organizationId, breakout.id);
    this.realtime.breakoutState(
      principal.meetingId,
      toBreakoutStateDelta({
        meetingId: principal.meetingId,
        session: breakout,
        rooms,
        memberships,
        now: new Date(),
      }),
    );
    void mediaSessionId;
  }

  // --- internals --------------------------------------------------------------

  private computeTimerColumns(
    timer: { durationSec: number } | undefined,
    closingWarningSec: number,
    now: Date,
  ): {
    timerEndsAt?: Date;
    closingWarningAt?: Date;
    timerSetByAccountId?: string;
    timerSetAt?: Date;
  } {
    if (timer === undefined) return {};
    const timerEndsAt = new Date(now.getTime() + timer.durationSec * 1000);
    const rawWarning = new Date(timerEndsAt.getTime() - closingWarningSec * 1000);
    const closingWarningAt = rawWarning.getTime() < now.getTime() ? now : rawWarning;
    return { timerEndsAt, closingWarningAt, timerSetAt: now };
  }

  private async meetingIdFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<string> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    if (occurrence !== null) return occurrence.meetingId;
    throw invalidToken();
  }
}

export function invalidToken(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

export function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

export function notPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'BREAKOUT_NOT_PERMITTED',
    'You are not permitted to perform this breakout control',
  );
}

export function observeNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'BREAKOUT_OBSERVE_NOT_PERMITTED',
    'You are not permitted to observe this breakout',
  );
}

export function tooFewRooms(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'BREAKOUT_TOO_FEW_ROOMS',
    'At least two breakout rooms are required',
  );
}

export function alreadyOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'BREAKOUT_ALREADY_OPEN',
    'A breakout session is already open for this room',
  );
}

export function notOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'BREAKOUT_NOT_OPEN',
    'No breakout session is open',
  );
}

export function roomClosed(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'BREAKOUT_CLOSED',
    'The target breakout room is closed',
  );
}

export function noTimer(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'BREAKOUT_NO_TIMER',
    'No timer is set on this breakout session',
  );
}

export function mediaSessionNotActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEDIA_SESSION_NOT_ACTIVE',
    'The session is not active',
  );
}

export function meetingEnded(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEETING_ENDED', 'This meeting has ended');
}

export function meetingCancelled(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEETING_CANCELLED',
    'This meeting was cancelled',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
