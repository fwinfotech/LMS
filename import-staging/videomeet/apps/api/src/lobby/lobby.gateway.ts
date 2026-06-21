import { Inject, Injectable } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { PrismaClient } from '@repo/database';
import { ROLE_PERMISSIONS, type OrgRole } from '@repo/shared';
import type { Server, Socket } from 'socket.io';
import { TokenService } from '../auth/token.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type {
  ArrivalDecidedDelta,
  ArrivalWaitingDelta,
  LobbyRealtimePort,
} from './lobby-realtime.port.js';
import type { ArrivalFlagDto } from './dto/admission.dto.js';
import type { ArrivalSelfDto } from './dto/arrivals.dto.js';
import type { RoomStateDto } from './dto/room.dto.js';

/** Rooms: staff host-level, staff assistant-level, and a per-arrival self room. */
function hostRoom(meetingId: string): string {
  return `lobby:${meetingId}:host`;
}
function assistantRoom(meetingId: string): string {
  return `lobby:${meetingId}:assistant`;
}
function arrivalRoom(arrivalId: string): string {
  return `arrival:${arrivalId}`;
}

/** The principal a handshake resolves to (DB-authoritative, like the HTTP guards). */
export interface SocketPrincipal {
  kind: 'member' | 'host' | 'guest';
  meetingId: string;
  /** host-level (owner/admin/host) vs assistant-level for the projection split. */
  level: 'host' | 'assistant' | null;
  arrivalId?: string;
}

/**
 * T091/T092 — push-only socket.io `/lobby` gateway (R1/R2). It carries NO
 * mutations: every authoritative write is a REST endpoint, and this gateway
 * re-emits the committed delta. It is also the default {@link LobbyRealtimePort}
 * adapter (bound in lobby.module). Handshake auth resolves the principal exactly
 * as the HTTP guards do (DB-authoritative) and joins entitled rooms; a failed
 * verify or a guest attempting the staff room is disconnected (default-deny,
 * Article VI). Mounted only when `LOBBY_REALTIME_ENABLED`.
 */
@Injectable()
@WebSocketGateway({ namespace: '/lobby', cors: { origin: true } })
export class LobbyGateway implements LobbyRealtimePort, OnGatewayConnection {
  @WebSocketServer() server!: Server;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
  ) {}

  async handleConnection(socket: Socket): Promise<void> {
    if (!this.env.lobbyRealtimeEnabled) {
      socket.disconnect(true);
      return;
    }
    const token = this.tokenFrom(socket);
    if (token === null) {
      socket.disconnect(true);
      return;
    }
    const principal = await this.resolve(token);
    if (principal === null) {
      socket.disconnect(true); // default-deny
      return;
    }
    socket.data.principal = principal;
    socket.data.token = token;
    await this.joinEntitledRooms(socket, principal);
  }

  @SubscribeMessage('lobby:subscribe')
  async subscribe(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { meetingId?: string },
  ): Promise<void> {
    const principal = socket.data.principal as SocketPrincipal | undefined;
    const token = socket.data.token as string | undefined;
    if (principal === undefined || body?.meetingId === undefined) return;

    if (principal.kind === 'member' && token !== undefined) {
      // Re-check member entitlement for THIS meeting (DB-authoritative).
      const scoped = await this.resolveMemberForMeeting(token, body.meetingId);
      if (scoped === null) return; // default-deny
      socket.data.principal = scoped;
      await this.joinEntitledRooms(socket, scoped);
      return;
    }
    // Host/guest: only their own meeting is joinable.
    if (body.meetingId !== principal.meetingId) return;
    await this.joinEntitledRooms(socket, principal);
  }

  @SubscribeMessage('lobby:heartbeat')
  async heartbeat(@ConnectedSocket() socket: Socket): Promise<void> {
    const principal = socket.data.principal as SocketPrincipal | undefined;
    if (principal?.arrivalId === undefined) return;
    // Refresh lastSeenAt so the idle sweep does not mark a live arrival LEFT.
    await this.prisma.lobbyArrival.updateMany({
      where: { id: principal.arrivalId, state: 'WAITING' },
      data: { lastSeenAt: new Date() },
    });
  }

  // --- LobbyRealtimePort (push) ---------------------------------------------

  arrivalWaiting(meetingId: string, delta: ArrivalWaitingDelta): void {
    this.emit(hostRoom(meetingId), 'lobby:arrival_waiting', delta.hostView);
    this.emit(assistantRoom(meetingId), 'lobby:arrival_waiting', delta.assistantView);
  }

  arrivalDecided(meetingId: string, delta: ArrivalDecidedDelta): void {
    this.emitBoth(meetingId, 'lobby:arrival_decided', delta);
  }

  arrivalLeft(meetingId: string, arrivalId: string): void {
    this.emitBoth(meetingId, 'lobby:arrival_left', { arrivalId });
  }

  roomChanged(meetingId: string, room: RoomStateDto): void {
    this.emitBoth(meetingId, 'lobby:room_changed', room);
  }

  flagAdded(meetingId: string, flag: ArrivalFlagDto): void {
    this.emitBoth(meetingId, 'lobby:flag_added', flag);
  }

  arrivalSelfState(arrivalId: string, self: ArrivalSelfDto): void {
    this.emit(arrivalRoom(arrivalId), 'arrival:state', self);
  }

  // --- internals ------------------------------------------------------------

  private emit(room: string, event: string, payload: unknown): void {
    // server is undefined in unit tests that bind the recording adapter instead;
    // guard so a stray call never throws.
    this.server?.to(room).emit(event, payload);
  }

  private emitBoth(meetingId: string, event: string, payload: unknown): void {
    this.emit(hostRoom(meetingId), event, payload);
    this.emit(assistantRoom(meetingId), event, payload);
  }

  private tokenFrom(socket: Socket): string | null {
    const auth = socket.handshake.auth as { token?: unknown } | undefined;
    if (auth !== undefined && typeof auth.token === 'string') return auth.token;
    return null;
  }

  private async joinEntitledRooms(
    socket: Socket,
    principal: SocketPrincipal,
  ): Promise<void> {
    if (principal.kind === 'guest') {
      if (principal.arrivalId !== undefined) {
        await socket.join(arrivalRoom(principal.arrivalId));
      }
      return; // guests NEVER join the staff room (FR-024 on the wire)
    }
    if (principal.level === 'host') {
      await socket.join(hostRoom(principal.meetingId));
    } else if (principal.level === 'assistant') {
      await socket.join(assistantRoom(principal.meetingId));
    }
  }

  /** Resolve a token to a principal, DB-authoritative (mirrors the HTTP guards). */
  async resolve(token: string): Promise<SocketPrincipal | null> {
    // 1) Member access token → re-check membership + lobby:read (+ live grant
    //    for assistants) for the meeting.
    const access = await this.tokens.verifyAccessToken(token);
    if (access !== null) {
      const session = await this.prisma.session.findUnique({
        where: { id: access.sid },
        include: {
          account: {
            include: { memberships: { where: { status: 'ACTIVE' } } },
          },
        },
      });
      const membership = session?.account.memberships[0];
      if (session === null || membership === undefined) return null;
      // A member stays connected but joins no room until lobby:subscribe names a
      // meeting (entitlement re-checked there, DB-authoritative).
      return { kind: 'member', meetingId: '', level: null };
    }

    // 2) meeting_host session token → host room for that meeting.
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findFirst({
        where: { id: host.mid, organizationId: host.org },
        select: { id: true },
      });
      if (meeting === null) return null;
      return { kind: 'host', meetingId: meeting.id, level: 'host' };
    }

    // 3) guest_session token → ONLY their own arrival room.
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findFirst({
        where: { id: guest.sub, organizationId: guest.org },
        select: { id: true },
      });
      if (identity === null) return null;
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      if (meetingId === null) return null;
      const arrival = await this.prisma.lobbyArrival.findFirst({
        where: { meetingId, guestIdentityId: identity.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      return {
        kind: 'guest',
        meetingId,
        level: null,
        ...(arrival !== null ? { arrivalId: arrival.id } : {}),
      };
    }

    return null;
  }

  /** Resolve a member access token to a meeting-scoped principal (for lobby:subscribe). */
  async resolveMemberForMeeting(
    token: string,
    meetingId: string,
  ): Promise<SocketPrincipal | null> {
    const access = await this.tokens.verifyAccessToken(token);
    if (access === null) return null;
    const session = await this.prisma.session.findUnique({
      where: { id: access.sid },
      include: {
        account: {
          include: {
            memberships: { where: { status: 'ACTIVE' } },
          },
        },
      },
    });
    const membership = session?.account.memberships[0];
    if (session === null || membership === undefined) return null;
    const role = membership.role as OrgRole;
    if (!ROLE_PERMISSIONS[role].has('lobby:read')) return null;
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: membership.organizationId },
      select: { id: true, hostAccountId: true },
    });
    if (meeting === null) return null;
    if (role === 'HOST' && meeting.hostAccountId !== session.accountId) return null;
    if (role === 'ASSISTANT') {
      const grant = await this.prisma.preScreeningGrant.findFirst({
        where: {
          organizationId: membership.organizationId,
          meetingId,
          assistantAccountId: session.accountId,
          revokedAt: null,
        },
        select: { id: true },
      });
      if (grant === null) return null;
    }
    const level: 'host' | 'assistant' =
      role === 'ASSISTANT' ? 'assistant' : 'host';
    return { kind: 'member', meetingId, level };
  }

  private async meetingIdFromRef(
    organizationId: string,
    meetingRef: string,
  ): Promise<string | null> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingRef, organizationId },
      select: { id: true },
    });
    if (meeting !== null) return meeting.id;
    const occurrence = await this.prisma.meetingOccurrence.findFirst({
      where: { id: meetingRef, organizationId },
      select: { meetingId: true },
    });
    return occurrence?.meetingId ?? null;
  }
}
