import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MediaEvents, type MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type {
  MediaRoomModeWire,
} from './dto/media-access.dto.js';
import type { RoomModeDto } from './dto/session-room.dto.js';
import { meetingLayoutToMode, toRoomMode } from './media.mappers.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/** A host principal resolved from a meeting_host token (mode change is host-only). */
interface HostPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  accountId: string;
  auditActor: MediaActor;
  actorLabel: string;
}

/**
 * T064 — host-authoritative room-mode change (US4, FR-021/FR-022/FR-023). The
 * token is verified in-handler and MUST resolve to a host (a `meeting_host`
 * token); a non-host attempt → 403 PERMISSION_DENIED + recorded
 * media.mode_change_denied (default-deny). A permitted change is a guarded
 * compare-and-set (last-write-wins; never contradictory), recorded
 * media.mode_changed (old→new, actor, correlation), and broadcast to the whole
 * room (SC-008). Scoped by the token's `org` claim via the raw PrismaClient (R6).
 */
@Injectable()
export class MediaModeService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  async setMode(
    sessionToken: string,
    meetingId: string,
    mode: MediaRoomModeWire,
    correlationId: string,
  ): Promise<RoomModeDto> {
    const principal = await this.resolveHost(
      sessionToken,
      meetingId,
      mode,
      correlationId,
    );
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();

    const session = await this.ensureSession(principal, meeting.layoutMode);
    if (session.endedAt !== null) {
      throw invalidMediaState('The session has ended — mode change is meaningless');
    }

    const previousMode = session.mode as MediaRoomModeWire;
    const changedAt = new Date();
    // Guarded compare-and-set: LWW. A losing concurrent writer re-reads and
    // converges; we always re-read the row so the response reflects the truth
    // even when our own CAS lost (both changes recorded, never contradictory).
    await this.prisma.mediaSession.updateMany({
      where: { id: session.id, mode: previousMode },
      data: {
        mode,
        modeChangedByAccountId: principal.accountId,
        modeChangedAt: changedAt,
      },
    });
    const after = await this.prisma.mediaSession.findUniqueOrThrow({
      where: { id: session.id },
    });

    await this.audit.record(
      MediaEvents.modeChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousMode,
        newMode: mode,
        correlationId,
      }),
    );

    const dto = toRoomMode({
      meetingId,
      previousMode,
      newMode: after.mode as MediaRoomModeWire,
      changedByActor: principal.actorLabel,
      changedAt,
      correlationId,
    });
    this.realtime.modeChanged(meetingId, dto);
    return dto;
  }

  // --- internals ------------------------------------------------------------

  /**
   * Resolve a host principal (default-deny). A `meeting_host` token for THIS
   * meeting is a host. A `guest_session` token is a participant → denied
   * (recorded). Anything else → INVALID_TOKEN.
   */
  private async resolveHost(
    token: string,
    meetingId: string,
    attemptedMode: MediaRoomModeWire,
    correlationId: string,
  ): Promise<HostPrincipal> {
    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: host.mid },
      });
      if (meeting === null || meeting.organizationId !== host.org) {
        throw invalidToken();
      }
      if (meeting.id !== meetingId) throw notFound();
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        accountId: meeting.hostAccountId,
        auditActor: { actorType: 'ACCOUNT', actorAccountId: meeting.hostAccountId },
        actorLabel: `host:${meeting.hostAccountId}`,
      };
    }

    // A valid guest_session token is a non-host participant → denied + recorded.
    const guest = await this.tokens.verifyGuestSessionToken(token);
    if (guest !== null) {
      const identity = await this.prisma.guestIdentity.findUnique({
        where: { id: guest.sub },
      });
      if (identity !== null && identity.organizationId === guest.org) {
        await this.audit.record(
          MediaEvents.modeChangeDenied({
            organizationId: guest.org,
            actor: { actorType: 'GUEST', actorGuestId: identity.id },
            meetingId,
            attemptedMode,
            correlationId,
          }),
        );
      }
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Setting the room mode is a host-only control',
      );
    }

    throw invalidToken();
  }

  private async ensureSession(
    principal: HostPrincipal,
    layoutMode: string,
  ): Promise<MediaSession> {
    const existing = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
    });
    if (existing !== null) return existing;
    // The host may set the mode before any participant joined — create the
    // session lazily so the chosen mode is authoritative when they arrive.
    const base = `org_${principal.organizationId}__mtg_${principal.meetingId}`;
    const roomName =
      principal.occurrenceId !== null
        ? `${base}__occ_${principal.occurrenceId}`
        : base;
    try {
      return await this.prisma.mediaSession.create({
        data: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          occurrenceId: principal.occurrenceId,
          roomName,
          mode: meetingLayoutToMode(layoutMode),
        },
      });
    } catch {
      return this.prisma.mediaSession.findFirstOrThrow({
        where: {
          organizationId: principal.organizationId,
          meetingId: principal.meetingId,
          occurrenceId: principal.occurrenceId,
        },
      });
    }
  }
}

function invalidToken(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function invalidMediaState(message: string): AppException {
  return new AppException(HttpStatus.CONFLICT, 'INVALID_MEDIA_STATE', message);
}
