import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ModerationEvents } from '../audit/moderation-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type { ModerationActionResultDto } from './dto/moderation.dto.js';
import type { ParticipantStateDelta } from './dto/session-events.dto.js';
import {
  MODERATION_MEDIA_PORT,
  type ModerationMediaPort,
} from './moderation-media.port.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/** A verified session principal resolved from a guest_session/meeting_host token (R6). */
export interface ModerationPrincipal {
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

/**
 * Feature 027 — the in-meeting MODERATION service (US1: force-mute / unmute /
 * eject). Owns the PUBLIC moderation path: verifies the 002 `guest_session`/
 * `meeting_host` session token IN-HANDLER (R6) and scopes by the token's `org`
 * claim via the RAW PrismaClient (never the request-scoped TenantPrismaService —
 * a guest/host token carries no @OrgScoped member request; the 004/005 split).
 *
 * Default-deny (FR-001): only a host token OR a host-delegated ASSISTANT (the
 * caller's own ParticipantMediaState role is ASSISTANT) may moderate; anyone else
 * is refused 403 MODERATION_NOT_PERMITTED and the attempt is recorded
 * (moderation.action_denied). Force-mute sets micMuted=true AND the forceMutedAt
 * marker (SEPARATE from self-control so updateSelf cannot clear it, FR-002); eject
 * transitions the row to DISCONNECTED AND flips the owning LobbyArrival to EJECTED
 * (FR-003). The control plane commits + audits + pushes the realtime delta WITHOUT
 * a live SFU; the SFU mute/disconnect is a best-effort effect behind the
 * MODERATION_MEDIA_PORT (FR-007).
 */
@Injectable()
export class ModerationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(MODERATION_MEDIA_PORT)
    private readonly media: ModerationMediaPort,
    @Inject(SESSION_REALTIME_PORT)
    private readonly realtime: SessionRealtimePort,
  ) {}

  /** Host/assistant force-mutes a participant (FR-002). Idempotent. */
  async forceMute(
    sessionToken: string,
    meetingId: string,
    participantId: string,
    correlationId: string,
  ): Promise<ModerationActionResultDto> {
    const ctx = await this.requireModerator(sessionToken, meetingId, 'force_mute', correlationId);
    const target = await this.requireTarget(ctx.session.id, participantId);

    const now = new Date();
    const updated = await this.prisma.participantMediaState.update({
      where: { id: target.id },
      data: {
        micMuted: true,
        forceMutedAt: now,
        forceMutedByAccountId: ctx.principal.accountId,
      },
    });

    await this.audit.record(
      ModerationEvents.forceMuted({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        participantId: target.id,
        correlationId,
      }),
    );

    // Best-effort SFU mute (no live server in dev/tests).
    await this.media.forceMute({
      roomName: ctx.session.roomName,
      identity: target.resolvedIdentityKey,
    });

    this.realtime.participantState(meetingId, this.stateDelta(updated));
    return this.result(updated);
  }

  /** Host/assistant lifts a force-mute (FR-002). Idempotent; restores self-control. */
  async unmute(
    sessionToken: string,
    meetingId: string,
    participantId: string,
    correlationId: string,
  ): Promise<ModerationActionResultDto> {
    const ctx = await this.requireModerator(sessionToken, meetingId, 'unmute', correlationId);
    const target = await this.requireTarget(ctx.session.id, participantId);

    // Clear the host-mute marker; the participant regains self-control. The mic
    // stays muted (a courtesy default) — the participant may now self-unmute.
    const updated = await this.prisma.participantMediaState.update({
      where: { id: target.id },
      data: { forceMutedAt: null, forceMutedByAccountId: null },
    });

    await this.audit.record(
      ModerationEvents.unmuted({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        participantId: target.id,
        correlationId,
      }),
    );

    this.realtime.participantState(meetingId, this.stateDelta(updated));
    return this.result(updated);
  }

  /**
   * Host/assistant ejects a participant (FR-003): the row goes DISCONNECTED and the
   * owning LobbyArrival flips to EJECTED (so a return is non-live — never
   * auto-readmitted; a locked room refuses ROOM_LOCKED). Idempotent.
   */
  async eject(
    sessionToken: string,
    meetingId: string,
    participantId: string,
    correlationId: string,
  ): Promise<ModerationActionResultDto> {
    const ctx = await this.requireModerator(sessionToken, meetingId, 'eject', correlationId);
    const target = await this.requireTarget(ctx.session.id, participantId);

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.participantMediaState.update({
        where: { id: target.id },
        data: {
          connectionState: 'DISCONNECTED',
          ejectedAt: now,
          ejectedByAccountId: ctx.principal.accountId,
          leftAt: now,
          droppedAt: now,
        },
      });
      // Flip the owning admitted arrival to EJECTED so a re-entry is non-live
      // (FR-003): the readmission fast-path no longer matches, and a locked room
      // refuses the fresh arrival (ROOM_LOCKED). Guarded so it touches one arrival.
      if (target.lobbyArrivalId !== null) {
        await tx.lobbyArrival.updateMany({
          where: { id: target.lobbyArrivalId, state: 'ADMITTED' },
          data: { state: 'EJECTED', leftAt: now },
        });
      }
      return row;
    });

    await this.audit.record(
      ModerationEvents.ejected({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        participantId: target.id,
        correlationId,
      }),
    );

    // Best-effort SFU disconnect (no live server in dev/tests).
    await this.media.forceDisconnect({
      roomName: ctx.session.roomName,
      identity: target.resolvedIdentityKey,
    });

    // The participant is gone — reuse the existing participant_left delta.
    this.realtime.participantLeft(meetingId, updated.id);
    return this.result(updated);
  }

  // --- internals ------------------------------------------------------------

  /**
   * Resolve the caller, require the live session, and enforce default-deny
   * (host OR host-delegated assistant). On refusal, record moderation.action_denied
   * and throw 403 MODERATION_NOT_PERMITTED (FR-001).
   */
  private async requireModerator(
    sessionToken: string,
    meetingId: string,
    attemptedAction: string,
    correlationId: string,
  ): Promise<{ principal: ModerationPrincipal; session: MediaSession }> {
    const principal = await this.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const permitted =
      principal.isHostToken || (await this.callerIsAssistant(principal));
    if (!permitted) {
      await this.audit.record(
        ModerationEvents.actionDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          attemptedAction,
          correlationId,
        }),
      );
      throw notPermitted();
    }
    return { principal, session };
  }

  /**
   * A host-delegated ASSISTANT (FR-001): the caller's account holds an ACTIVE
   * ASSISTANT membership in this org (the lobby ASSISTANT precedent — the
   * live-delegation requirement is the role check at the service layer, R5). A
   * guest (no accountId) is never an assistant.
   */
  async callerIsAssistant(principal: ModerationPrincipal): Promise<boolean> {
    if (principal.accountId === null) return false;
    const membership = await this.prisma.membership.findFirst({
      where: {
        organizationId: principal.organizationId,
        accountId: principal.accountId,
        role: 'ASSISTANT',
        status: 'ACTIVE',
      },
    });
    return membership !== null;
  }

  /** The moderation target must be a participant of THIS session (else NOT_FOUND). */
  private async requireTarget(
    mediaSessionId: string,
    participantId: string,
  ): Promise<ParticipantMediaState> {
    const row = await this.prisma.participantMediaState.findFirst({
      where: { id: participantId, mediaSessionId },
    });
    if (row === null) throw notFound();
    return row;
  }

  private async requireSession(
    principal: ModerationPrincipal,
  ): Promise<MediaSession> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
    if (session === null) throw notFound();
    return session;
  }

  /** Resolve a `guest_session` or `meeting_host` token to a principal (R6). */
  async resolvePrincipal(token: string): Promise<ModerationPrincipal> {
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

  private stateDelta(row: ParticipantMediaState): ParticipantStateDelta {
    const quality: ParticipantStateDelta['qualityLevel'] =
      row.qualityLevel === 'GOOD' ||
      row.qualityLevel === 'FAIR' ||
      row.qualityLevel === 'POOR'
        ? (row.qualityLevel as ParticipantStateDelta['qualityLevel'])
        : 'UNKNOWN';
    return {
      participantId: row.id,
      micMuted: row.micMuted,
      cameraOn: row.cameraOn,
      qualityLevel: quality,
      connectionState:
        row.connectionState as ParticipantStateDelta['connectionState'],
      audioFirst: row.audioFirst,
    };
  }

  private result(row: ParticipantMediaState): ModerationActionResultDto {
    return {
      participantId: row.id,
      connectionState: row.connectionState,
      micMuted: row.micMuted,
      forceMuted: row.forceMutedAt !== null,
      ejected: row.ejectedAt !== null,
    };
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
  return new AppException(
    HttpStatus.FORBIDDEN,
    'INVALID_TOKEN',
    'The session token is not valid',
  );
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function notPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'MODERATION_NOT_PERMITTED',
    'Only the host or a host-delegated assistant may moderate',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
