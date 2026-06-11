import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  ChatChannel,
  ChatPolicy,
  MediaSession,
  PrismaClient,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ChatEvents } from '../audit/chat-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { TokenService } from '../auth/token.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import {
  FILE_LINK_PORT,
  type FileLinkPort,
} from './file-link.port.js';
import {
  RETENTION_POLICY_PORT,
  type RetentionPolicyPort,
} from './retention-policy.port.js';
import {
  TEMPLATE_CHAT_POLICY_PORT,
  type TemplateChatPolicyPort,
} from './template-chat-policy.port.js';
import type {
  ChatFileLinkDto,
  ChatHistoryDto,
  ChatMessageDto,
} from './dto/chat.dto.js';
import {
  resolveChatRole,
  toChatHistory,
  toChatMessage,
  toChatMessagePayload,
} from './chat.mappers.js';

/** A verified chat principal resolved from a guest_session/meeting_host token (R6). */
export interface ChatPrincipal {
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
 * T025 — the chat-history + room-message service (US1). Owns the PUBLIC chat path:
 * verifies the 002 `guest_session`/`meeting_host` session token IN-HANDLER (R6) and
 * scopes by the token's `org` claim via the RAW PrismaClient (never the
 * request-scoped TenantPrismaService — guests have no @OrgScoped request, the 004
 * split). An ordinary ROOM message is *history*, NOT audit (FR-027). The principal
 * resolution + role resolution + channel/policy ensure helpers are reused by every
 * sibling chat service (announcement/private/control/moderation/export).
 */
@Injectable()
export class ChatService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tokens: TokenService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(TEMPLATE_CHAT_POLICY_PORT)
    private readonly templatePolicy: TemplateChatPolicyPort,
    @Inject(RETENTION_POLICY_PORT)
    private readonly retentionPolicy: RetentionPolicyPort,
    @Inject(FILE_LINK_PORT) private readonly fileLink: FileLinkPort,
  ) {}

  /** Post a plain-text room message (FR-001/FR-003/FR-004). No audit (history, FR-027). */
  async postRoomMessage(input: {
    sessionToken: string;
    meetingId: string;
    body?: string;
    fileRef?: string;
    correlationId: string;
  }): Promise<ChatMessageDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);
    const channel = await this.ensureChannel(principal, session);
    const role = await this.resolveRole(principal, session);

    const body = this.validateBody(input.body, input.fileRef);
    const row = await this.prisma.chatMessage.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        scope: 'ROOM',
        authorType: principal.auditActor.actorType,
        authorAccountId: principal.accountId,
        authorGuestId: principal.guestIdentityId,
        authorResolvedIdentityKey: principal.resolvedIdentityKey,
        authorDisplayName: principal.claimedDisplayName,
        authorRole: role,
        body,
        fileRef: input.fileRef ?? null,
        correlationId: input.correlationId,
      },
    });

    const dto = toChatMessage(row);
    this.realtime.chatMessage(principal.meetingId, toChatMessagePayload(dto));
    // NO audit — an ordinary room message is history (FR-027).
    return dto;
  }

  /**
   * Post an announcement (US2, FR-005/FR-006): default-deny — caller is host
   * (always) OR (announceMode = HOST_AND_ASSISTANT AND caller is assistant). A
   * refusal → 403 ANNOUNCE_NOT_PERMITTED + chat.announce_denied recorded and NO
   * broadcast. A success records chat.announcement (a trust-relevant action, unlike
   * an ordinary room message).
   */
  async postAnnouncement(input: {
    sessionToken: string;
    meetingId: string;
    body: string;
    correlationId: string;
  }): Promise<ChatMessageDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.requireLiveSession(principal);
    const channel = await this.ensureChannel(principal, session);
    const policy = await this.ensurePolicy(principal, channel);
    const role = await this.resolveRole(principal, session);

    if (!this.canAnnounce(role, policy)) {
      await this.recordModerationDenied(principal, channel, session, {
        eventType: 'ANNOUNCE_DENIED',
        reason: 'not_permitted',
        correlationId: input.correlationId,
      });
      await this.audit.record(
        ChatEvents.announceDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          reason: 'not_permitted',
          correlationId: input.correlationId,
        }),
      );
      throw announceNotPermitted();
    }

    const body = this.validateBody(input.body, undefined);
    const row = await this.prisma.chatMessage.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        scope: 'ANNOUNCEMENT',
        authorType: principal.auditActor.actorType,
        authorAccountId: principal.accountId,
        authorGuestId: principal.guestIdentityId,
        authorResolvedIdentityKey: principal.resolvedIdentityKey,
        authorDisplayName: principal.claimedDisplayName,
        authorRole: role,
        body,
        correlationId: input.correlationId,
      },
    });

    const dto = toChatMessage(row);
    this.realtime.chatAnnouncement(
      principal.meetingId,
      toChatMessagePayload(dto),
    );
    await this.audit.record(
      ChatEvents.announcement({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        messageId: row.id,
        correlationId: input.correlationId,
      }),
    );
    return dto;
  }

  /**
   * The authoritative history read (FR-002): ROOM + ANNOUNCEMENT the room sees,
   * PLUS the PRIVATE messages the caller is a party to (a server-side membership
   * read on ChatMessageRecipient, never client filtering — FR-012/SC-005).
   * Tombstoned rows are projected as deleted (FR-018); cursor-paged.
   */
  async getHistory(input: {
    sessionToken: string;
    meetingId: string;
    scope?: 'room' | 'announcement' | 'private';
    before?: string;
    limit?: number;
  }): Promise<ChatHistoryDto> {
    const principal = await this.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.requireMeeting(principal);
    const session = await this.findSession(principal);
    const channel = session !== null ? await this.findChannel(session.id) : null;
    const policy = channel !== null ? await this.findPolicy(channel.id) : null;
    const role = await this.resolveRole(principal, session);
    const canAnnounce = this.canAnnounce(role, policy);

    if (channel === null) {
      return toChatHistory({
        meetingId: input.meetingId,
        channel: null,
        policy: null,
        messages: [],
        canAnnounce,
        nextBefore: null,
      });
    }

    const limit = clampLimit(input.limit);
    const beforeDate = this.resolveBefore(input.before);

    // Visibility: ROOM + ANNOUNCEMENT always; PRIVATE only where the caller is a
    // party (membership on ChatMessageRecipient — server-side scope, SC-005).
    const scopeFilter = this.scopeFilter(input.scope);
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        ...(beforeDate !== null ? { createdAt: { lt: beforeDate } } : {}),
        ...(scopeFilter !== null ? { scope: scopeFilter } : {}),
        OR: [
          { scope: { in: ['ROOM', 'ANNOUNCEMENT'] } },
          {
            scope: 'PRIVATE',
            recipients: {
              some: {
                recipientResolvedIdentityKey: principal.resolvedIdentityKey,
              },
            },
          },
        ],
      },
      include: { recipients: true },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    // Oldest→newest within the page (the read returns desc; reverse for display).
    const ordered = [...page].reverse();
    const messages: ChatMessageDto[] = [];
    for (const row of ordered) {
      const fileLink = await this.resolveFileLink(
        row.fileRef,
        row.state,
        principal.resolvedIdentityKey,
      );
      messages.push(toChatMessage(row, { recipients: row.recipients, fileLink }));
    }
    const nextBefore = hasMore
      ? (page[page.length - 1]?.createdAt.toISOString() ?? null)
      : null;

    return toChatHistory({
      meetingId: input.meetingId,
      channel,
      policy,
      messages,
      canAnnounce,
      nextBefore,
    });
  }

  // --- shared helpers reused by sibling chat services -------------------------

  /** Resolve a `guest_session` or `meeting_host` token to a chat principal (R6). */
  async resolvePrincipal(token: string): Promise<ChatPrincipal> {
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

  /** The caller's resolved chat role (HOST | ASSISTANT | PARTICIPANT) from the roster. */
  async resolveRole(
    principal: ChatPrincipal,
    session: MediaSession | null,
  ): Promise<'HOST' | 'ASSISTANT' | 'PARTICIPANT'> {
    if (principal.isHostToken) return 'HOST';
    let rosterRole: string | null = null;
    if (session !== null) {
      const row = await this.prisma.participantMediaState.findUnique({
        where: {
          mediaSessionId_resolvedIdentityKey: {
            mediaSessionId: session.id,
            resolvedIdentityKey: principal.resolvedIdentityKey,
          },
        },
        select: { participantRole: true },
      });
      rosterRole = row?.participantRole ?? null;
    }
    return resolveChatRole({ isHostToken: principal.isHostToken, rosterRole });
  }

  /** Lazily create the ChatChannel (idempotent on mediaSessionId @unique) + its policy. */
  async ensureChannel(
    principal: ChatPrincipal,
    session: MediaSession,
  ): Promise<ChatChannel> {
    const existing = await this.findChannel(session.id);
    if (existing !== null) {
      await this.ensurePolicy(principal, existing);
      return existing;
    }
    try {
      const created = await this.prisma.chatChannel.create({
        data: {
          organizationId: principal.organizationId,
          mediaSessionId: session.id,
          meetingId: principal.meetingId,
        },
      });
      await this.ensurePolicy(principal, created);
      return created;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.findChannel(session.id);
        if (row !== null) {
          await this.ensurePolicy(principal, row);
          return row;
        }
      }
      throw err;
    }
  }

  /** Seed the sibling ChatPolicy (announce mode from the template seam; toggles off). */
  async ensurePolicy(
    principal: ChatPrincipal,
    channel: ChatChannel,
  ): Promise<ChatPolicy> {
    const existing = await this.findPolicy(channel.id);
    if (existing !== null) return existing;
    const template = await this.templatePolicy.defaultPolicyFor(
      principal.meetingId,
    );
    try {
      return await this.prisma.chatPolicy.create({
        data: {
          organizationId: principal.organizationId,
          chatChannelId: channel.id,
          announceMode: template.announceMode,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const row = await this.findPolicy(channel.id);
        if (row !== null) return row;
      }
      throw err;
    }
  }

  async findChannel(mediaSessionId: string): Promise<ChatChannel | null> {
    return this.prisma.chatChannel.findUnique({ where: { mediaSessionId } });
  }

  async findPolicy(chatChannelId: string): Promise<ChatPolicy | null> {
    return this.prisma.chatPolicy.findUnique({ where: { chatChannelId } });
  }

  /** The active MediaSession for the principal's meeting (occurrence-scoped if set). */
  async findSession(principal: ChatPrincipal): Promise<MediaSession | null> {
    return this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
  }

  /** Require a LIVE MediaSession (else 409 — the room is not active, FR terminal). */
  async requireLiveSession(principal: ChatPrincipal): Promise<MediaSession> {
    await this.requireMeeting(principal);
    const session = await this.findSession(principal);
    if (session === null || session.endedAt !== null) {
      throw mediaSessionNotActive();
    }
    return session;
  }

  /** The meeting must exist + not be terminal (409 MEETING_ENDED/CANCELLED). */
  async requireMeeting(principal: ChatPrincipal): Promise<void> {
    const meeting = await this.prisma.meeting.findFirst({
      where: {
        id: principal.meetingId,
        organizationId: principal.organizationId,
      },
    });
    if (meeting === null) throw notFound();
    if (meeting.status === 'CANCELLED') throw meetingCancelled();
    if (meeting.status === 'ENDED') throw meetingEnded();
  }

  /** Whether the resolved role may announce under the policy (default-deny). */
  canAnnounce(
    role: 'HOST' | 'ASSISTANT' | 'PARTICIPANT',
    policy: ChatPolicy | null,
  ): boolean {
    if (role === 'HOST') return true;
    if (role === 'ASSISTANT' && policy?.announceMode === 'HOST_AND_ASSISTANT') {
      return true;
    }
    return false;
  }

  /** Validate the message body (FR-004) against the configured env bound. */
  validateBody(body: string | undefined, fileRef: string | undefined): string | null {
    const trimmed = body?.trim() ?? '';
    if (trimmed.length === 0) {
      if (fileRef !== undefined && fileRef !== null && fileRef.length > 0) {
        return null; // a file-only message is allowed
      }
      throw validationFailed('A message must have a non-empty body or a file reference');
    }
    if (trimmed.length > this.env.chatMessageMaxChars) {
      throw validationFailed('The message exceeds the maximum length');
    }
    return trimmed;
  }

  /** Resolve a fileRef to the per-viewer file-link projection (FR-013, the 010 seam). */
  async resolveFileLink(
    fileRef: string | null,
    state: string,
    viewerKey: string,
  ): Promise<ChatFileLinkDto | null> {
    if (fileRef === null || state === 'TOMBSTONED') return null;
    const access = await this.fileLink.resolveAccess(fileRef, viewerKey);
    return {
      ref: fileRef,
      renderable: access.renderable,
      accessible: access.accessible,
    };
  }

  /**
   * T059 — retention-due maintenance (US6): compute ChatMessage.retentionDueAt =
   * meeting.endedAt + the org window (RetentionPolicyPort) and set legalHold for a
   * session's messages. Driven by the 014 seam (safe default when absent, FR-016).
   * Called lazily by the sweeper (and exposed for tests). Idempotent.
   */
  async refreshRetentionForMeeting(meetingId: string): Promise<void> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { id: true, organizationId: true },
    });
    if (meeting === null) return;
    const session = await this.prisma.mediaSession.findFirst({
      where: { meetingId, organizationId: meeting.organizationId },
      orderBy: { startedAt: 'desc' },
      select: { id: true, endedAt: true },
    });
    if (session === null) return;
    const decision = await this.retentionPolicy.retentionFor({
      meetingId,
      meetingEndedAt: session.endedAt,
    });
    await this.prisma.chatMessage.updateMany({
      where: { mediaSessionId: session.id, organizationId: meeting.organizationId },
      data: {
        retentionDueAt: decision.retainUntil,
        legalHold: decision.legalHold,
      },
    });
  }

  /**
   * Append a ChatModerationEvent for a denial (announce/private/delete) — the
   * 013 timeline-feeding record written alongside the AuditRecorder event (same
   * correlationId, R8). PII-free; NEVER a message body.
   */
  async recordModerationDenied(
    principal: ChatPrincipal,
    channel: ChatChannel,
    session: MediaSession,
    input: {
      eventType: 'ANNOUNCE_DENIED' | 'PRIVATE_DENIED' | 'DELETE_DENIED';
      reason: string;
      targetMessageId?: string;
      targetParticipantKey?: string;
      correlationId: string;
    },
  ): Promise<void> {
    await this.prisma.chatModerationEvent.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType: input.eventType,
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        targetMessageId: input.targetMessageId ?? null,
        targetParticipantKey: input.targetParticipantKey ?? null,
        reason: input.reason,
        correlationId: input.correlationId,
      },
    });
  }

  // --- internals --------------------------------------------------------------

  private scopeFilter(
    scope: 'room' | 'announcement' | 'private' | undefined,
  ): 'ROOM' | 'ANNOUNCEMENT' | 'PRIVATE' | null {
    switch (scope) {
      case 'room':
        return 'ROOM';
      case 'announcement':
        return 'ANNOUNCEMENT';
      case 'private':
        return 'PRIVATE';
      default:
        return null;
    }
  }

  private resolveBefore(before: string | undefined): Date | null {
    if (before === undefined) return null;
    const parsed = new Date(before);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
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

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) return 50;
  return Math.max(1, Math.min(100, Math.trunc(limit)));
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

function validationFailed(message: string): AppException {
  return new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message);
}

function mediaSessionNotActive(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEDIA_SESSION_NOT_ACTIVE',
    'The session is not active',
  );
}

function meetingEnded(): AppException {
  return new AppException(HttpStatus.CONFLICT, 'MEETING_ENDED', 'This meeting has ended');
}

function meetingCancelled(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'MEETING_CANCELLED',
    'This meeting was cancelled',
  );
}

function announceNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'ANNOUNCE_NOT_PERMITTED',
    'You are not permitted to announce',
  );
}

function occurrenceRefOrNull(meetingRef: string, meetingId: string): string | null {
  return meetingRef !== meetingId ? meetingRef : null;
}
