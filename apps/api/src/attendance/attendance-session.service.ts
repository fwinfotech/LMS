import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MediaSession, PrismaClient } from '@repo/database';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { AttendanceService } from './attendance.service.js';
import { AttendanceFinalizeService } from './attendance-finalize.service.js';
import { toAttendanceRecordItemDto } from './attendance.mappers.js';
import type { AttendanceFinalizeResultDto } from './dto/attendance-finalize.dto.js';
import type { AttendanceRecordItemDto } from './dto/attendance-report.dto.js';

interface SessionPrincipal {
  organizationId: string;
  meetingId: string;
  occurrenceId: string | null;
  resolvedIdentityKey: string;
  accountId: string | null;
  isHostToken: boolean;
}

/**
 * T056/T090 — the token-in-handler attendance service (the recording-surface precedent).
 * Verifies the 002 meeting_host / guest_session token via TokenService and scopes by the
 * token's org claim using the RAW global PrismaClient (never the request-scoped
 * TenantPrismaService — guests have no @OrgScoped member request). Host-token finalize
 * (default-deny: a participant/guest token is refused) and the participant self-view
 * (own attendance record only).
 */
@Injectable()
export class AttendanceSessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly attendance: AttendanceService,
    private readonly finalizer: AttendanceFinalizeService,
  ) {}

  async finalizeWithToken(input: {
    sessionToken: string;
    mediaSessionId: string;
    issueCertificates: boolean;
    correlationId?: string;
  }): Promise<AttendanceFinalizeResultDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (!principal.isHostToken) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'Only the host may finalize a session attendance',
      );
    }
    const session = await this.resolveSession(principal, input.mediaSessionId);
    return this.finalizer.finalize({
      session,
      actor: { actorType: 'ACCOUNT', actorAccountId: principal.accountId as string },
      actorAccountId: principal.accountId,
      issueCertificates: input.issueCertificates,
      ...(input.correlationId !== undefined && input.correlationId.length > 0
        ? { correlationId: input.correlationId }
        : {}),
    });
  }

  async myAttendance(input: {
    sessionToken: string;
    mediaSessionId: string;
  }): Promise<AttendanceRecordItemDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    const session = await this.resolveSession(principal, input.mediaSessionId);
    const record = await this.prisma.attendanceRecord.findFirst({
      where: {
        mediaSessionId: session.id,
        resolvedIdentityKey: principal.resolvedIdentityKey,
      },
      include: { certificate: true },
    });
    if (record === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'No attendance record for you in this session',
      );
    }
    return toAttendanceRecordItemDto(record);
  }

  // --- internals -------------------------------------------------------------

  private async resolveSession(
    principal: SessionPrincipal,
    mediaSessionId: string,
  ): Promise<MediaSession> {
    const session = await this.prisma.mediaSession.findFirst({
      where: { id: mediaSessionId, organizationId: principal.organizationId },
    });
    if (session === null || session.meetingId !== principal.meetingId) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Session not found');
    }
    void this.attendance; // kept for symmetry (self-view reads the persisted record)
    return session;
  }

  /** Resolve a guest_session or meeting_host token to a session principal (the 004 R6 seam). */
  private async resolvePrincipal(token: string): Promise<SessionPrincipal> {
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
        isHostToken: false,
      };
    }

    const host = await this.tokens.verifyMeetingJoinToken(token, 'HOST');
    if (host !== null) {
      const meeting = await this.prisma.meeting.findUnique({ where: { id: host.mid } });
      if (meeting === null || meeting.organizationId !== host.org) throw invalidToken();
      return {
        organizationId: host.org,
        meetingId: meeting.id,
        occurrenceId: host.oid ?? null,
        resolvedIdentityKey: `acct:${meeting.hostAccountId}`,
        accountId: meeting.hostAccountId,
        isHostToken: true,
      };
    }

    throw invalidToken();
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

function invalidToken(): AppException {
  return new AppException(HttpStatus.FORBIDDEN, 'INVALID_TOKEN', 'The session token is not valid');
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
