import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  ChatChannel,
  MediaSession,
  ParticipantMediaState,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ChatEvents } from '../audit/chat-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import { ChatService, type ChatPrincipal } from './chat.service.js';
import { resolveChatRole, toChatMessage, toChatMessagePayload } from './chat.mappers.js';
import type { ChatMessageDto } from './dto/chat.dto.js';

type ChatRole = 'HOST' | 'ASSISTANT' | 'PARTICIPANT';

/**
 * The pure, side-effect-free private-pair resolver (data-model.md machine, FR-008):
 * HOST↔ASSISTANT → ALLOW always; HOST↔PARTICIPANT → ALLOW iff
 * allowHostParticipantPrivate; ASSISTANT↔PARTICIPANT → ALLOW iff
 * allowAssistantParticipantPrivate; PARTICIPANT↔PARTICIPANT → DENY always (not a
 * toggle); any other/ambiguous → DENY (Article VI default-deny). Symmetric in the
 * two roles. Exported + unit-tested (T036) so a future change is explicit.
 */
export function resolvePrivatePair(input: {
  senderRole: ChatRole;
  recipientRole: ChatRole;
  allowHostParticipantPrivate: boolean;
  allowAssistantParticipantPrivate: boolean;
}): 'ALLOW' | 'DENY' {
  const pair = new Set<ChatRole>([input.senderRole, input.recipientRole]);
  const has = (a: ChatRole, b: ChatRole): boolean =>
    pair.has(a) && pair.has(b) && (input.senderRole !== input.recipientRole || a === b);

  // HOST ↔ ASSISTANT — always allowed.
  if (has('HOST', 'ASSISTANT')) return 'ALLOW';
  // HOST ↔ PARTICIPANT — host-governed.
  if (has('HOST', 'PARTICIPANT')) {
    return input.allowHostParticipantPrivate ? 'ALLOW' : 'DENY';
  }
  // ASSISTANT ↔ PARTICIPANT — host-governed.
  if (has('ASSISTANT', 'PARTICIPANT')) {
    return input.allowAssistantParticipantPrivate ? 'ALLOW' : 'DENY';
  }
  // PARTICIPANT ↔ PARTICIPANT — always denied (not a toggle).
  // HOST ↔ HOST / ASSISTANT ↔ ASSISTANT — staff peers are allowed (host↔assistant
  // is always permitted; co-staff is the same trust tier).
  if (pair.size === 1 && (input.senderRole === 'HOST' || input.senderRole === 'ASSISTANT')) {
    return 'ALLOW';
  }
  return 'DENY';
}

/**
 * T038 — the private-message service (US3). Resolves the caller + each recipient's
 * roster role, authorizes EVERY pair (default-deny matrix, FR-008/FR-009 — if ANY
 * recipient forms a forbidden pair the WHOLE send is refused, no partial delivery),
 * inserts an ACTIVE PRIVATE ChatMessage + a ChatMessageRecipient row for the SENDER
 * and each recipient (so visibility is a server-side membership check, FR-012),
 * publishes a chatPrivate delta to the parties' identity rooms ONLY, and records
 * chat.private_message (scope + parties, NEVER the body — FR-010). Raw PrismaClient
 * org-claim scoping.
 */
@Injectable()
export class ChatPrivateService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly chat: ChatService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  async postPrivateMessage(input: {
    sessionToken: string;
    meetingId: string;
    recipientParticipantIds: string[];
    body?: string;
    fileRef?: string;
    correlationId: string;
  }): Promise<ChatMessageDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.chat.requireLiveSession(principal);
    const channel = await this.chat.ensureChannel(principal, session);
    const policy = await this.chat.ensurePolicy(principal, channel);
    const senderRole = await this.chat.resolveRole(principal, session);

    // Resolve each recipient's roster row → identity key + role (404 if not in room).
    const recipients = await this.resolveRecipients(
      session.id,
      input.recipientParticipantIds,
      principal.resolvedIdentityKey,
    );

    // Authorize EVERY pair (default-deny); any forbidden pair refuses the whole send.
    for (const recipient of recipients) {
      const verdict = resolvePrivatePair({
        senderRole,
        recipientRole: recipient.role,
        allowHostParticipantPrivate: policy.allowHostParticipantPrivate,
        allowAssistantParticipantPrivate: policy.allowAssistantParticipantPrivate,
      });
      if (verdict === 'DENY') {
        await this.recordDenied(
          principal,
          channel,
          session,
          recipients.map((r) => r.resolvedIdentityKey),
          input.correlationId,
        );
        throw privateNotPermitted();
      }
    }

    const body = this.chat.validateBody(input.body, input.fileRef);
    const recipientKeys = recipients.map((r) => r.resolvedIdentityKey);
    // The sender is also a party (so their own history includes the conversation).
    const partyRows = [
      {
        resolvedIdentityKey: principal.resolvedIdentityKey,
        role: senderRole,
      },
      ...recipients.map((r) => ({
        resolvedIdentityKey: r.resolvedIdentityKey,
        role: r.role,
      })),
    ];
    // Deduplicate (the sender could not be a recipient — resolveRecipients excludes
    // self — but guard anyway so the @@unique never trips).
    const uniqueParties = dedupeByKey(partyRows);

    const row = await this.prisma.chatMessage.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        scope: 'PRIVATE',
        authorType: principal.auditActor.actorType,
        authorAccountId: principal.accountId,
        authorGuestId: principal.guestIdentityId,
        authorResolvedIdentityKey: principal.resolvedIdentityKey,
        authorDisplayName: principal.claimedDisplayName,
        authorRole: senderRole,
        body,
        fileRef: input.fileRef ?? null,
        correlationId: input.correlationId,
        recipients: {
          create: uniqueParties.map((p) => ({
            organizationId: principal.organizationId,
            recipientResolvedIdentityKey: p.resolvedIdentityKey,
            recipientRole: p.role,
          })),
        },
      },
      include: { recipients: true },
    });

    const dto = toChatMessage(row, { recipients: row.recipients });
    // Deliver to the sender's + recipients' identity rooms only (server-side scope).
    const deliveryKeys = uniqueParties.map((p) => p.resolvedIdentityKey);
    this.realtime.chatPrivate(
      principal.meetingId,
      deliveryKeys,
      toChatMessagePayload(dto),
    );
    await this.audit.record(
      ChatEvents.privateMessage({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        messageId: row.id,
        recipientKeys,
        correlationId: input.correlationId,
      }),
    );
    return dto;
  }

  // --- internals --------------------------------------------------------------

  private async resolveRecipients(
    mediaSessionId: string,
    participantIds: string[],
    senderKey: string,
  ): Promise<{ resolvedIdentityKey: string; role: ChatRole }[]> {
    const out: { resolvedIdentityKey: string; role: ChatRole }[] = [];
    for (const id of participantIds) {
      const row: ParticipantMediaState | null =
        await this.prisma.participantMediaState.findFirst({
          where: { id, mediaSessionId },
        });
      if (row === null) throw notFound();
      if (row.resolvedIdentityKey === senderKey) continue; // self is implicitly a party
      out.push({
        resolvedIdentityKey: row.resolvedIdentityKey,
        role: resolveChatRole({ isHostToken: false, rosterRole: row.participantRole }),
      });
    }
    if (out.length === 0) {
      throw validationFailed('At least one distinct recipient is required');
    }
    return out;
  }

  private async recordDenied(
    principal: ChatPrincipal,
    channel: ChatChannel,
    session: MediaSession,
    recipientKeys: readonly string[],
    correlationId: string,
  ): Promise<void> {
    await this.chat.recordModerationDenied(principal, channel, session, {
      eventType: 'PRIVATE_DENIED',
      reason: 'participant_pair_denied',
      correlationId,
    });
    await this.audit.record(
      ChatEvents.privateDenied({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        meetingId: principal.meetingId,
        reason: 'participant_pair_denied',
        recipientKeys,
        correlationId,
      }),
    );
  }
}

function dedupeByKey(
  rows: { resolvedIdentityKey: string; role: ChatRole }[],
): { resolvedIdentityKey: string; role: ChatRole }[] {
  const seen = new Set<string>();
  const out: { resolvedIdentityKey: string; role: ChatRole }[] = [];
  for (const r of rows) {
    if (seen.has(r.resolvedIdentityKey)) continue;
    seen.add(r.resolvedIdentityKey);
    out.push(r);
  }
  return out;
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function validationFailed(message: string): AppException {
  return new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message);
}

function privateNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'PRIVATE_NOT_PERMITTED',
    'This private message is not permitted',
  );
}
