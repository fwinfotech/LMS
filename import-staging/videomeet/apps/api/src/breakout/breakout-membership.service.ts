import { Inject, Injectable } from '@nestjs/common';
import type {
  BreakoutMembership,
  BreakoutRoom,
  BreakoutSession,
  MediaParticipantRole,
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
} from '@repo/database';
import { BreakoutEvents } from '../audit/breakout-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  MEDIA_SERVER_PORT,
  type MediaServerPort,
} from '../media/media-server.port.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import {
  BREAKOUT_CHAT_SCOPE_PORT,
  type BreakoutChatScopePort,
} from './breakout-chat-scope.port.js';
import {
  BreakoutService,
  notFound,
  notOpen,
  roomClosed,
} from './breakout.service.js';
import type { BreakoutPrincipal } from './breakout.service.js';
import {
  toBreakoutMovedPayload,
  toMovePlacement,
  toMyPlacement,
  type MintedCredential,
} from './breakout.mappers.js';
import type {
  MovePlacementDto,
  MyBreakoutPlacementDto,
} from './dto/breakout.dto.js';

/**
 * T028/T035 — assign/move: the server-authoritative membership write + the target-
 * room credential mint via 004's MediaServerPort. The membership row is the TRUTH
 * (the token is NEVER stored — the 004/005 rule; the participant fetches it from
 * GET …/me). A media-plane-unavailable mint still writes the row (no half-move/
 * stranded — SC-006). All host-only (default-deny via BreakoutService.requireHost).
 * Raw PrismaClient org-claim scoping.
 */
@Injectable()
export class BreakoutMembershipService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly base: BreakoutService,
    private readonly audit: AuditRecorder,
    @Inject(MEDIA_SERVER_PORT) private readonly mediaServer: MediaServerPort,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(BREAKOUT_CHAT_SCOPE_PORT)
    private readonly chatScope: BreakoutChatScopePort,
  ) {}

  /** Assign a participant to a breakout (host-only). Equivalent to a move from main. */
  async assign(input: {
    sessionToken: string;
    meetingId: string;
    participantId: string;
    roomId: string;
    correlationId: string;
  }): Promise<MovePlacementDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.base.requireHost(principal, {
      attemptedAction: 'assign',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });
    const session = await this.base.findSession(principal);
    if (session === null) throw notOpen();
    const breakout = await this.base.requireOpenBreakout(principal, session.id);
    const room = await this.requireOpenRoom(principal, breakout.id, input.roomId);
    const target = await this.requireParticipant(principal, session.id, input.participantId);

    const membership = await this.placeMembership({
      principal,
      session,
      breakout,
      target,
      room,
      role: 'MEMBER',
    });

    await this.audit.record(
      BreakoutEvents.assigned({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        participantId: input.participantId,
        targetRoomId: room.id,
        correlationId: input.correlationId,
      }),
    );
    await this.base.appendEvent({
      principal,
      breakoutSessionId: breakout.id,
      mediaSessionId: session.id,
      eventType: 'ASSIGNED',
      targetParticipantId: input.participantId,
      targetResolvedIdentityKey: target.resolvedIdentityKey,
      targetRoomId: room.id,
      correlationId: input.correlationId,
      newValue: { roomId: room.id },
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
    await this.base.publishState(principal, breakout, session.id);

    return toMovePlacement(membership);
  }

  /**
   * Move a participant between rooms (or back to main, roomId null). Host-only.
   * Idempotent (same room → 200 same placement). Records breakout.moved source→
   * target (or breakout.observer_left when the moved row's role was OBSERVER). The
   * membership row is written to the target REGARDLESS of the mint outcome (SC-006).
   */
  async move(input: {
    sessionToken: string;
    meetingId: string;
    participantId: string;
    roomId: string | null;
    correlationId: string;
  }): Promise<MovePlacementDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.base.requireHost(principal, {
      attemptedAction: 'move',
      targetType: 'Meeting',
      targetId: principal.meetingId,
      correlationId: input.correlationId,
    });
    const session = await this.base.findSession(principal);
    if (session === null) throw notOpen();
    const breakout = await this.base.requireOpenBreakout(principal, session.id);

    const existing = await this.findMembershipByParticipant(
      principal,
      breakout.id,
      input.participantId,
    );
    if (existing === null) throw notFound();

    let room: BreakoutRoom | null = null;
    if (input.roomId !== null) {
      room = await this.requireOpenRoom(principal, breakout.id, input.roomId);
    }

    const sourceRoomId = existing.roomId;
    // Idempotent: already in the target room (incl. both null = main) → no-op 200.
    if (sourceRoomId === input.roomId) {
      return toMovePlacement(existing);
    }

    const wasObserver = existing.role === 'OBSERVER';
    const updated = await this.writeMove({
      principal,
      session,
      membership: existing,
      room,
    });

    if (wasObserver) {
      await this.audit.record(
        BreakoutEvents.observerLeft({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          participantId: input.participantId,
          sourceRoomId,
          correlationId: input.correlationId,
        }),
      );
      await this.base.appendEvent({
        principal,
        breakoutSessionId: breakout.id,
        mediaSessionId: session.id,
        eventType: 'OBSERVER_LEFT',
        targetParticipantId: input.participantId,
        targetResolvedIdentityKey: existing.resolvedIdentityKey,
        sourceRoomId,
        targetRoomId: input.roomId,
        correlationId: input.correlationId,
      });
    } else {
      await this.audit.record(
        BreakoutEvents.moved({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          participantId: input.participantId,
          sourceRoomId,
          targetRoomId: input.roomId,
          correlationId: input.correlationId,
        }),
      );
      await this.base.appendEvent({
        principal,
        breakoutSessionId: breakout.id,
        mediaSessionId: session.id,
        eventType: 'MOVED',
        targetParticipantId: input.participantId,
        targetResolvedIdentityKey: existing.resolvedIdentityKey,
        sourceRoomId,
        targetRoomId: input.roomId,
        correlationId: input.correlationId,
        previousValue: { roomId: sourceRoomId },
        newValue: { roomId: input.roomId },
      });
    }
    this.realtime.breakoutMoved(
      principal.meetingId,
      [existing.resolvedIdentityKey],
      toBreakoutMovedPayload({
        meetingId: principal.meetingId,
        breakoutSessionId: breakout.id,
        roomId: input.roomId,
        roomName: room?.name ?? null,
        role: updated.role,
        reason: 'moved',
      }),
    );
    await this.base.publishState(principal, breakout, session.id);

    return toMovePlacement(updated);
  }

  /**
   * The caller's OWN authoritative placement + the target-room credential (re-minted
   * via MediaServerPort for the current room, or null in main) + the membership-
   * scoped roster (incl. any visible OBSERVER). NO audit (a self-read is not trust-
   * relevant — the 004/006 convention).
   */
  async myPlacement(input: {
    sessionToken: string;
    meetingId: string;
  }): Promise<MyBreakoutPlacementDto> {
    const principal = await this.base.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const now = new Date();
    const session = await this.base.findSession(principal);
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

    const noCredential: MintedCredential = { token: null, serverUrl: null, expiresAt: null };
    const emptyChat = { available: false, channelKey: null };

    if (session === null || breakout === null) {
      return toMyPlacement({
        meetingId: principal.meetingId,
        session: null,
        membership: null,
        room: null,
        credential: noCredential,
        roomMembers: [],
        chatScope: emptyChat,
        now,
      });
    }

    const membership = await this.prisma.breakoutMembership.findUnique({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId: breakout.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });

    // Not in a breakout (no row, or roomId null = main): no breakout credential.
    if (membership === null || membership.roomId === null || membership.leftAt !== null) {
      return toMyPlacement({
        meetingId: principal.meetingId,
        session: breakout,
        membership,
        room: null,
        credential: noCredential,
        roomMembers: [],
        chatScope: emptyChat,
        now,
      });
    }

    const room = await this.prisma.breakoutRoom.findFirst({
      where: { organizationId: principal.organizationId, id: membership.roomId },
    });
    if (room === null || room.status === 'CLOSED') {
      return toMyPlacement({
        meetingId: principal.meetingId,
        session: breakout,
        membership,
        room: null,
        credential: noCredential,
        roomMembers: [],
        chatScope: emptyChat,
        now,
      });
    }

    // Mint best-effort: under a degraded media plane GET …/me still returns the
    // placement + roster (the row is the truth; the participant reconciles on
    // reconnect — FR-007/SC-006) rather than failing the read.
    const credential = await this.mintForRoomSafe({
      roomName: room.roomName,
      identity: principal.resolvedIdentityKey,
      displayName: principal.claimedDisplayName,
      role: membership.role === 'OBSERVER' ? 'OBSERVER' : 'PARTICIPANT',
    });
    // Stamp the credential bookkeeping (the token itself is never stored).
    await this.prisma.breakoutMembership.updateMany({
      where: { id: membership.id, organizationId: principal.organizationId },
      data: {
        credentialIssuedAt: now,
        credentialExpiresAt: credential.expiresAt,
      },
    });

    const roomMembers = await this.prisma.breakoutMembership.findMany({
      where: {
        organizationId: principal.organizationId,
        breakoutSessionId: breakout.id,
        roomId: room.id,
        leftAt: null,
      },
      orderBy: { assignedAt: 'asc' },
    });
    const scope = await this.chatScope.scopeFor(principal.meetingId, room.id);

    return toMyPlacement({
      meetingId: principal.meetingId,
      session: breakout,
      membership,
      room,
      credential,
      roomMembers,
      chatScope: { available: scope.channelAvailable, channelKey: scope.channelKey },
      now,
    });
  }

  // --- shared helpers (reused by observer + auto-assign) ----------------------

  /**
   * The guarded upsert of the single membership row keyed @@unique([session,
   * identity]) + the target-room credential mint (best-effort; the row is the
   * truth). Used by assign + observe; auto-assign reuses placeMany.
   */
  async placeMembership(input: {
    principal: BreakoutPrincipal;
    session: MediaSession;
    breakout: BreakoutSession;
    target: ResolvedParticipant;
    room: BreakoutRoom;
    role: 'MEMBER' | 'OBSERVER';
  }): Promise<BreakoutMembership> {
    const { principal, session, breakout, target, room, role } = input;
    const now = new Date();
    const credential = await this.mintForRoomSafe({
      roomName: room.roomName,
      identity: target.resolvedIdentityKey,
      displayName: target.displayName,
      role: role === 'OBSERVER' ? 'OBSERVER' : 'PARTICIPANT',
    });

    const membership = await this.prisma.breakoutMembership.upsert({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId: breakout.id,
          resolvedIdentityKey: target.resolvedIdentityKey,
        },
      },
      create: {
        organizationId: principal.organizationId,
        breakoutSessionId: breakout.id,
        roomId: room.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        resolvedIdentityKey: target.resolvedIdentityKey,
        participantId: target.participantId,
        accountId: target.accountId,
        guestIdentityId: target.guestIdentityId,
        displayName: target.displayName,
        role,
        assignedByAccountId: principal.accountId ?? 'system',
        assignedAt: now,
        credentialIssuedAt: credential.expiresAt !== null ? now : null,
        credentialExpiresAt: credential.expiresAt,
      },
      update: {
        roomId: room.id,
        role,
        leftAt: null,
        assignedByAccountId: principal.accountId ?? 'system',
        assignedAt: now,
        credentialIssuedAt: credential.expiresAt !== null ? now : null,
        credentialExpiresAt: credential.expiresAt,
      },
    });
    return membership;
  }

  /** Require an OPEN room in this session (else 409 BREAKOUT_CLOSED / BREAKOUT_NOT_OPEN). */
  async requireOpenRoom(
    principal: BreakoutPrincipal,
    breakoutSessionId: string,
    roomId: string,
  ): Promise<BreakoutRoom> {
    const room = await this.prisma.breakoutRoom.findFirst({
      where: { organizationId: principal.organizationId, id: roomId, breakoutSessionId },
    });
    if (room === null) throw notFound();
    if (room.status === 'CLOSED') throw roomClosed();
    return room;
  }

  /** Resolve a target participant's identity + role from their ParticipantMediaState. */
  async requireParticipant(
    principal: BreakoutPrincipal,
    mediaSessionId: string,
    participantId: string,
  ): Promise<ResolvedParticipant> {
    const row = await this.prisma.participantMediaState.findFirst({
      where: { organizationId: principal.organizationId, id: participantId, mediaSessionId },
    });
    if (row === null) throw notFound();
    return toResolvedParticipant(row);
  }

  async findMembershipByParticipant(
    principal: BreakoutPrincipal,
    breakoutSessionId: string,
    participantId: string,
  ): Promise<BreakoutMembership | null> {
    // The participantId is the ParticipantMediaState id; resolve to the identity key.
    const ps = await this.prisma.participantMediaState.findFirst({
      where: { organizationId: principal.organizationId, id: participantId },
      select: { resolvedIdentityKey: true },
    });
    if (ps === null) return null;
    return this.prisma.breakoutMembership.findUnique({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId,
          resolvedIdentityKey: ps.resolvedIdentityKey,
        },
      },
    });
  }

  /** Mint a target-room credential (throws on failure — the GET …/me path surfaces it). */
  async mintForRoom(input: {
    roomName: string;
    identity: string;
    displayName: string;
    role: MediaParticipantRole;
  }): Promise<MintedCredential> {
    const minted = await this.mediaServer.mintToken({
      roomName: input.roomName,
      identity: input.identity,
      displayName: input.displayName,
      participantRole: input.role,
      ttlSec: this.env.mediaTokenTtlSec,
    });
    return {
      token: minted.token,
      serverUrl: minted.serverUrl,
      expiresAt: minted.expiresAt,
    };
  }

  /** Mint best-effort (a failure does not block the membership write — SC-006). */
  async mintForRoomSafe(input: {
    roomName: string;
    identity: string;
    displayName: string;
    role: MediaParticipantRole;
  }): Promise<MintedCredential> {
    try {
      return await this.mintForRoom(input);
    } catch {
      // The membership row is the truth; the participant reconciles on reconnect.
      return { token: null, serverUrl: null, expiresAt: null };
    }
  }

  // --- internals --------------------------------------------------------------

  private async writeMove(input: {
    principal: BreakoutPrincipal;
    session: MediaSession;
    membership: BreakoutMembership;
    room: BreakoutRoom | null;
  }): Promise<BreakoutMembership> {
    const { principal, membership, room } = input;
    const now = new Date();
    let credential: MintedCredential = { token: null, serverUrl: null, expiresAt: null };
    if (room !== null) {
      credential = await this.mintForRoomSafe({
        roomName: room.roomName,
        identity: membership.resolvedIdentityKey,
        displayName: membership.displayName,
        role: membership.role === 'OBSERVER' ? 'OBSERVER' : 'PARTICIPANT',
      });
    }
    // The row is written REGARDLESS of the mint outcome (no half-move, SC-006).
    const updated = await this.prisma.breakoutMembership.update({
      where: { id: membership.id },
      data: {
        roomId: room?.id ?? null,
        assignedByAccountId: principal.accountId ?? 'system',
        assignedAt: now,
        credentialIssuedAt: credential.expiresAt !== null ? now : null,
        credentialExpiresAt: credential.expiresAt,
      },
    });
    return updated;
  }
}

export interface ResolvedParticipant {
  resolvedIdentityKey: string;
  participantId: string;
  accountId: string | null;
  guestIdentityId: string | null;
  displayName: string;
  participantRole: MediaParticipantRole;
}

export function toResolvedParticipant(
  row: ParticipantMediaState,
): ResolvedParticipant {
  return {
    resolvedIdentityKey: row.resolvedIdentityKey,
    participantId: row.id,
    accountId: row.accountId,
    guestIdentityId: row.guestIdentityId,
    displayName: row.displayName,
    participantRole: row.participantRole,
  };
}
