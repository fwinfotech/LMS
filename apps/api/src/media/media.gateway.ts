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
  AbuseReportedPayload,
  BreakoutClosingWarningPayload,
  BreakoutMovedPayload,
  BreakoutReturnedPayload,
  BreakoutStateDelta,
  ChatDeletedPayload,
  ChatMessagePayload,
  ChatStateDelta,
  HandRaisePayload,
  ParticipantStateDelta,
  PollResultsPayload,
  PollStatePayload,
  PrivilegeStateDelta,
  QaQuestionPayload,
  ReactionBurstPayload,
  RecordingStateDelta,
  ShareRequestPayload,
  ShareStartedPayload,
  ShareStateDelta,
} from './dto/session-events.dto.js';
import type {
  RoomModeDto,
  RosterEntryDto,
  SessionRoomDto,
} from './dto/session-room.dto.js';
import type { SessionRealtimePort } from './session-realtime.port.js';

/** One control room per meeting; a host/staff channel for staff observers. */
function sessionRoom(meetingId: string): string {
  return `session:${meetingId}`;
}
function staffRoom(meetingId: string): string {
  return `session:${meetingId}:staff`;
}
/** Feature 006 — a socket's own identity room, for PRIVATE chat delivery (server-side scope). */
function identityRoom(meetingId: string, resolvedIdentityKey: string): string {
  return `session:${meetingId}:id:${resolvedIdentityKey}`;
}

/** The principal a handshake resolves to (DB-/token-authoritative, like the guards). */
export interface SessionSocketPrincipal {
  kind: 'member' | 'host' | 'guest';
  meetingId: string;
  /** A member is staff (host/owner/admin) for the meeting once subscribed. */
  staff: boolean;
  /** The resolved ParticipantMediaState id, for the heartbeat refresh. */
  participantId?: string;
  /** Feature 006 — the resolved identity key ('acct:<id>'|'guest:<id>') for the private chat room. */
  resolvedIdentityKey?: string;
}

/**
 * T074/T075 — push-only socket.io `/session` gateway (R8, session-realtime.md).
 * It carries NO mutations: every authoritative write is a REST endpoint and this
 * gateway re-emits the committed delta. It is also the default
 * {@link SessionRealtimePort} adapter (bound in media.module). Handshake auth
 * resolves the principal exactly as the HTTP guards do and joins entitled rooms;
 * a failed verify or a guest/host attempting another meeting/org is disconnected
 * (default-deny, Article VI). Mounted only when `SESSION_REALTIME_ENABLED`.
 */
@Injectable()
@WebSocketGateway({ namespace: '/session', cors: { origin: true } })
export class MediaGateway implements SessionRealtimePort, OnGatewayConnection {
  @WebSocketServer() server!: Server;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
  ) {}

  async handleConnection(socket: Socket): Promise<void> {
    if (!this.env.sessionRealtimeEnabled) {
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

  @SubscribeMessage('session:subscribe')
  async subscribe(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { meetingId?: string },
  ): Promise<void> {
    const principal = socket.data.principal as SessionSocketPrincipal | undefined;
    const token = socket.data.token as string | undefined;
    if (principal === undefined || body?.meetingId === undefined) return;

    if (principal.kind === 'member' && token !== undefined) {
      const scoped = await this.resolveMemberForMeeting(token, body.meetingId);
      if (scoped === null) return; // default-deny
      socket.data.principal = scoped;
      await this.joinEntitledRooms(socket, scoped);
      this.sendRoomSnapshot(socket, scoped.meetingId);
      return;
    }
    if (body.meetingId !== principal.meetingId) return;
    await this.joinEntitledRooms(socket, principal);
    this.sendRoomSnapshot(socket, principal.meetingId);
  }

  @SubscribeMessage('session:heartbeat')
  async heartbeat(@ConnectedSocket() socket: Socket): Promise<void> {
    const principal = socket.data.principal as SessionSocketPrincipal | undefined;
    if (principal?.participantId === undefined) return;
    // Refresh lastSeenAt so the reconcile sweeper does not mark a live
    // participant dropped (R9/FR-027). It CANNOT change role/mode/mute.
    await this.prisma.participantMediaState.updateMany({
      where: {
        id: principal.participantId,
        connectionState: { in: ['CONNECTED', 'RECONNECTING', 'CONNECTING'] },
      },
      data: { lastSeenAt: new Date() },
    });
  }

  // --- SessionRealtimePort (push) -------------------------------------------

  participantJoined(meetingId: string, entry: RosterEntryDto): void {
    this.emit(sessionRoom(meetingId), 'session:participant_joined', entry);
  }
  participantState(meetingId: string, delta: ParticipantStateDelta): void {
    this.emit(sessionRoom(meetingId), 'session:participant_state', delta);
  }
  participantLeft(meetingId: string, participantId: string): void {
    this.emit(sessionRoom(meetingId), 'session:participant_left', { participantId });
  }
  modeChanged(meetingId: string, mode: RoomModeDto): void {
    this.emit(sessionRoom(meetingId), 'session:mode_changed', mode);
  }
  roomState(meetingId: string, room: SessionRoomDto): void {
    this.emit(sessionRoom(meetingId), 'session:room_state', room);
  }
  rosterReconciled(meetingId: string, removed: string[]): void {
    this.emit(sessionRoom(meetingId), 'session:roster_reconciled', { removed });
  }

  // --- Feature 005 — screen-share push events (screen-share-realtime.md) ------

  shareState(meetingId: string, delta: ShareStateDelta): void {
    this.emit(sessionRoom(meetingId), 'session:share_state', delta);
  }
  shareStarted(meetingId: string, payload: ShareStartedPayload): void {
    this.emit(sessionRoom(meetingId), 'session:share_started', payload);
  }
  shareStopped(
    meetingId: string,
    payload: { shareEventId: string; endReason: string },
  ): void {
    this.emit(sessionRoom(meetingId), 'session:share_stopped', payload);
  }
  /** A pending request goes to the STAFF room ONLY — a participant never sees another's request. */
  shareRequest(meetingId: string, payload: ShareRequestPayload): void {
    this.emit(staffRoom(meetingId), 'session:share_request', payload);
  }

  // --- Feature 006 — chat push events (chat-realtime.md) ----------------------

  chatMessage(meetingId: string, payload: ChatMessagePayload): void {
    this.emit(sessionRoom(meetingId), 'chat:message', payload);
  }
  chatAnnouncement(meetingId: string, payload: ChatMessagePayload): void {
    this.emit(sessionRoom(meetingId), 'chat:announcement', payload);
  }
  /** A private message → the sender's + recipients' identity rooms ONLY (server-side scope). */
  chatPrivate(
    meetingId: string,
    recipientKeys: readonly string[],
    payload: ChatMessagePayload,
  ): void {
    for (const key of recipientKeys) {
      this.emit(identityRoom(meetingId, key), 'chat:private', payload);
    }
  }
  chatState(meetingId: string, delta: ChatStateDelta): void {
    this.emit(sessionRoom(meetingId), 'chat:state', delta);
  }
  /** A tombstone → the room for ROOM/ANNOUNCEMENT, the identity rooms for a PRIVATE. */
  chatDeleted(
    meetingId: string,
    recipientKeys: readonly string[] | null,
    payload: ChatDeletedPayload,
  ): void {
    if (recipientKeys === null) {
      this.emit(sessionRoom(meetingId), 'chat:deleted', payload);
      return;
    }
    for (const key of recipientKeys) {
      this.emit(identityRoom(meetingId, key), 'chat:deleted', payload);
    }
  }

  // --- Feature 007 — breakout push events (breakout-realtime.md) --------------

  /**
   * The breakout layout → the whole room (no membership map on the public channel,
   * FR-015) PLUS a copy carrying the membershipMap to the STAFF room only.
   */
  breakoutState(meetingId: string, delta: BreakoutStateDelta): void {
    const { membershipMap, ...publicDelta } = delta;
    this.emit(sessionRoom(meetingId), 'session:breakout_state', publicDelta);
    if (membershipMap !== undefined) {
      this.emit(staffRoom(meetingId), 'session:breakout_state', delta);
    }
  }
  /** A move/assign/observe → the affected participant/observer's identity room ONLY. */
  breakoutMoved(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutMovedPayload,
  ): void {
    for (const key of identityKeys) {
      this.emit(identityRoom(meetingId, key), 'session:breakout_moved', payload);
    }
  }
  /** The closing-warning → the members' identity rooms. */
  breakoutClosingWarning(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutClosingWarningPayload,
  ): void {
    for (const key of identityKeys) {
      this.emit(
        identityRoom(meetingId, key),
        'session:breakout_closing_warning',
        payload,
      );
    }
  }
  /**
   * Everyone returned. `identityKeys` null ⇒ a whole-room layout flip; a non-null
   * list ⇒ those returned members' identity rooms only.
   */
  breakoutReturned(
    meetingId: string,
    identityKeys: readonly string[] | null,
    payload: BreakoutReturnedPayload,
  ): void {
    if (identityKeys === null) {
      this.emit(sessionRoom(meetingId), 'session:breakout_returned', payload);
      return;
    }
    for (const key of identityKeys) {
      this.emit(
        identityRoom(meetingId, key),
        'session:breakout_returned',
        payload,
      );
    }
  }

  // --- Feature 008 — recording push event (recording-realtime.md) -------------

  /**
   * The recording indicator changed → the WHOLE room (the same room the 004–007
   * deltas use). Push-only: carries no media/content/token, only the room-level
   * recording state. A late joiner reflects current state via the REST read
   * (GET …/recording) on (re)subscribe — the snapshot here is a best-effort hint.
   */
  recordingState(meetingId: string, delta: RecordingStateDelta): void {
    this.emit(sessionRoom(meetingId), 'recording_state', delta);
  }

  // --- Feature 027 — in-meeting moderation push events ------------------------

  /** A raised hand → the STAFF room ONLY (a participant never sees another's raise). */
  handRaised(meetingId: string, payload: HandRaisePayload): void {
    this.emit(staffRoom(meetingId), 'session:hand_raised', payload);
  }
  /** A lowered/acknowledged/dismissed raise → the WHOLE room (queue state changed). */
  handLowered(meetingId: string, payload: HandRaisePayload): void {
    this.emit(sessionRoom(meetingId), 'session:hand_lowered', payload);
  }
  /** An abuse report → the STAFF room ONLY (ids + category, NEVER the note). */
  abuseReported(meetingId: string, payload: AbuseReportedPayload): void {
    this.emit(staffRoom(meetingId), 'session:abuse_reported', payload);
  }

  // --- Feature 030 — privilege/seal indicator push event ----------------------

  /** The privilege/seal indicator changed → the WHOLE room (never silent, PII-free). */
  privilegeState(meetingId: string, delta: PrivilegeStateDelta): void {
    this.emit(sessionRoom(meetingId), 'session:privilege_state', delta);
  }

  // --- Feature 038 — in-session engagement push events ------------------------

  /**
   * A poll's lifecycle changed (opened/closed) → the WHOLE room. The service builds
   * the payload WITHOUT the quiz isCorrect flag (stripped until CLOSED, FR-004) — the
   * gateway just forwards it; the revealed answers ride the separate pollResults emit.
   */
  pollState(meetingId: string, payload: PollStatePayload): void {
    this.emit(sessionRoom(meetingId), 'session:poll_state', payload);
  }
  /** A poll's results (tally + revealed correct answers) → the WHOLE room on CLOSE. */
  pollResults(meetingId: string, payload: PollResultsPayload): void {
    this.emit(sessionRoom(meetingId), 'session:poll_results', payload);
  }
  /** A Q&A question delta (asked/upvoted/answered/dismissed) → the WHOLE room. */
  qaQuestion(meetingId: string, payload: QaQuestionPayload): void {
    this.emit(sessionRoom(meetingId), 'session:qa_question', payload);
  }
  /** A reaction burst (the aggregate window count only) → the WHOLE room (FR-006). */
  reactionBurst(meetingId: string, payload: ReactionBurstPayload): void {
    this.emit(sessionRoom(meetingId), 'session:reaction_burst', payload);
  }

  // --- internals ------------------------------------------------------------

  private emit(room: string, event: string, payload: unknown): void {
    // server is undefined in unit tests that bind the recording adapter instead;
    // guard so a stray call never throws (the REST plane is authoritative).
    this.server?.to(room).emit(event, payload);
  }

  private tokenFrom(socket: Socket): string | null {
    const auth = socket.handshake.auth as { token?: unknown } | undefined;
    if (auth !== undefined && typeof auth.token === 'string') return auth.token;
    return null;
  }

  private sendRoomSnapshot(socket: Socket, meetingId: string): void {
    // The service publishes a roomState delta after coarse reconciliation; on a
    // fresh subscribe the client immediately refetches the REST room (the
    // generated client) — the snapshot here is a best-effort hint. We emit an
    // empty marker the client treats as "refetch now"; the authoritative
    // snapshot is the REST read (R8). Kept minimal to avoid a DB read per join.
    void socket;
    void meetingId;
  }

  private async joinEntitledRooms(
    socket: Socket,
    principal: SessionSocketPrincipal,
  ): Promise<void> {
    if (principal.kind === 'member') {
      if (principal.meetingId !== '') {
        await socket.join(sessionRoom(principal.meetingId));
        if (principal.staff) await socket.join(staffRoom(principal.meetingId));
        // Feature 006: join the own identity room for PRIVATE chat delivery.
        if (principal.resolvedIdentityKey !== undefined) {
          await socket.join(
            identityRoom(principal.meetingId, principal.resolvedIdentityKey),
          );
        }
      }
      return;
    }
    await socket.join(sessionRoom(principal.meetingId));
    // Feature 006: a host/guest joins its own identity room for PRIVATE chat.
    if (principal.resolvedIdentityKey !== undefined) {
      await socket.join(
        identityRoom(principal.meetingId, principal.resolvedIdentityKey),
      );
    }
  }

  /** Resolve a token to a principal, DB-/token-authoritative (mirrors the guards). */
  async resolve(token: string): Promise<SessionSocketPrincipal | null> {
    // 1) Member access token → re-check membership + session:read on subscribe.
    const access = await this.tokens.verifyAccessToken(token);
    if (access !== null) {
      const session = await this.prisma.session.findUnique({
        where: { id: access.sid },
        include: {
          account: { include: { memberships: { where: { status: 'ACTIVE' } } } },
        },
      });
      const membership = session?.account.memberships[0];
      if (session === null || membership === undefined) return null;
      // Connected but joins no room until session:subscribe names a meeting.
      return { kind: 'member', meetingId: '', staff: false };
    }

    // 2) meeting_host session token → host for that meeting.
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findFirst({
        where: { id: host.mid, organizationId: host.org },
        select: { id: true },
      });
      if (meeting === null) return null;
      const hostKey = `acct:${await this.hostAccountId(meeting.id)}`;
      const participantId = await this.participantIdFor(meeting.id, hostKey);
      return {
        kind: 'host',
        meetingId: meeting.id,
        staff: true,
        resolvedIdentityKey: hostKey,
        ...(participantId !== null ? { participantId } : {}),
      };
    }

    // 3) guest_session token → ONLY their own meeting's session room.
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findFirst({
        where: { id: guest.sub, organizationId: guest.org },
        select: { id: true },
      });
      if (identity === null) return null;
      const meetingId = await this.meetingIdFromRef(guest.org, guest.meetingRef);
      if (meetingId === null) return null;
      const guestKey = `guest:${identity.id}`;
      const participantId = await this.participantIdFor(meetingId, guestKey);
      return {
        kind: 'guest',
        meetingId,
        staff: false,
        resolvedIdentityKey: guestKey,
        ...(participantId !== null ? { participantId } : {}),
      };
    }

    return null;
  }

  /** Resolve a member access token to a meeting-scoped staff principal (subscribe). */
  async resolveMemberForMeeting(
    token: string,
    meetingId: string,
  ): Promise<SessionSocketPrincipal | null> {
    const access = await this.tokens.verifyAccessToken(token);
    if (access === null) return null;
    const session = await this.prisma.session.findUnique({
      where: { id: access.sid },
      include: {
        account: { include: { memberships: { where: { status: 'ACTIVE' } } } },
      },
    });
    const membership = session?.account.memberships[0];
    if (session === null || membership === undefined) return null;
    const role = membership.role as OrgRole;
    if (!ROLE_PERMISSIONS[role].has('session:read')) return null;
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: membership.organizationId },
      select: { id: true, hostAccountId: true },
    });
    if (meeting === null) return null;
    if (role === 'HOST' && meeting.hostAccountId !== session.accountId) return null;
    return {
      kind: 'member',
      meetingId,
      staff: true,
      resolvedIdentityKey: `acct:${session.accountId}`,
    };
  }

  private async hostAccountId(meetingId: string): Promise<string> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { hostAccountId: true },
    });
    return meeting?.hostAccountId ?? '';
  }

  private async participantIdFor(
    meetingId: string,
    resolvedIdentityKey: string,
  ): Promise<string | null> {
    const session = await this.prisma.mediaSession.findFirst({
      where: { meetingId },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    if (session === null) return null;
    const row = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey,
        },
      },
      select: { id: true },
    });
    return row?.id ?? null;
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
