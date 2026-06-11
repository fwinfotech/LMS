import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ChatMessage, PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { ChatEvents } from '../audit/chat-events.js';
import type { MediaActor } from '../audit/media-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from '../media/session-realtime.port.js';
import { ChatControlService } from './chat-control.service.js';
import { ChatService } from './chat.service.js';
import { toChatDeletedPayload, toChatMessage } from './chat.mappers.js';
import type { ChatMessageDto } from './dto/chat.dto.js';

/** The deletion-reason values the tombstone primitive accepts. */
type DeletionReason = 'RETENTION_EXPIRY' | 'MODERATION' | 'SELF' | 'ADMIN_HARD';

/** The outcome of a tombstone call (so the caller can publish the right delta). */
export interface TombstoneOutcome {
  /** The post-tombstone row (already tombstoned if it was a re-delete). */
  readonly row: ChatMessage;
  /** Whether THIS call performed the tombstone (false = idempotent no-op). */
  readonly changed: boolean;
  /** The PRIVATE party keys (for the chat:deleted identity-room scope); null for ROOM/ANNOUNCEMENT. */
  readonly recipientKeys: readonly string[] | null;
}

/**
 * T054 — the chat-moderation service. Introduces the TOMBSTONE PRIMITIVE reused by
 * the retention sweeper (US6): a guarded `updateMany WHERE id = … AND deletedAt IS
 * NULL` that sets state=TOMBSTONED, clears body+fileRef, stamps deletedAt/reason/
 * deletedBy* and NEVER deletes the row (FR-018). Idempotent (a re-delete matches
 * zero rows → no-op). Clears the pin if the message was pinned, in the SAME tx
 * (FR-014). The moderate path is default-deny (FR-020): host (always) OR assistant
 * per policy OR the author (self-delete) — else 403 DELETE_NOT_PERMITTED +
 * chat.delete_denied recorded, message unchanged. An admin `hard` delete STILL
 * tombstones (ADMIN_HARD), never erases. Raw PrismaClient org-claim scoping.
 */
@Injectable()
export class ChatModerationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly chat: ChatService,
    private readonly control: ChatControlService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
  ) {}

  /**
   * The guarded tombstone primitive. Returns the post-state row + whether this
   * call changed it. Clears the pin (in `tx`) if this message was pinned. NEVER
   * deletes the row. Reused by moderate-delete AND the retention sweeper.
   */
  async tombstone(
    messageId: string,
    input: {
      reason: DeletionReason;
      deletedByType: 'ACCOUNT' | 'GUEST' | 'SYSTEM';
      deletedByAccountId?: string | null;
      deletedByGuestId?: string | null;
      correlationId: string;
      actor: MediaActor;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<TombstoneOutcome> {
    const run = async (
      client: Prisma.TransactionClient,
    ): Promise<TombstoneOutcome> => {
      const before = await client.chatMessage.findUnique({
        where: { id: messageId },
        include: { recipients: true },
      });
      if (before === null) throw notFound();
      const recipientKeys =
        before.scope === 'PRIVATE'
          ? before.recipients.map((r) => r.recipientResolvedIdentityKey)
          : null;

      // Idempotent: a re-delete of a tombstoned message matches zero rows.
      const guarded = await client.chatMessage.updateMany({
        where: { id: messageId, deletedAt: null },
        data: {
          state: 'TOMBSTONED',
          body: null,
          fileRef: null,
          deletedAt: new Date(),
          deletionReason: input.reason,
          deletedByType: input.deletedByType,
          deletedByAccountId: input.deletedByAccountId ?? null,
          deletedByGuestId: input.deletedByGuestId ?? null,
        },
      });
      const after = await client.chatMessage.findUniqueOrThrow({
        where: { id: messageId },
      });
      if (guarded.count === 0) {
        // Already tombstoned — a safe no-op (Article XII).
        return { row: after, changed: false, recipientKeys };
      }

      // Clear the pin if this message was pinned (same tx, FR-014). Passes the
      // resolved MediaActor so the unpin is audited (chat.unpinned) consistently.
      await this.control.clearPinIfTargeted(client, {
        organizationId: before.organizationId,
        chatChannelId: before.chatChannelId,
        mediaSessionId: before.mediaSessionId,
        meetingId: before.meetingId,
        messageId,
        actor: input.actor,
        correlationId: input.correlationId,
      });

      // The append-only moderation/retention record (013 timeline feed, R8).
      await client.chatModerationEvent.create({
        data: {
          organizationId: before.organizationId,
          chatChannelId: before.chatChannelId,
          mediaSessionId: before.mediaSessionId,
          meetingId: before.meetingId,
          eventType:
            input.reason === 'RETENTION_EXPIRY'
              ? 'RETENTION_DELETED'
              : 'MESSAGE_DELETED',
          actorType: input.deletedByType,
          actorAccountId: input.deletedByAccountId ?? null,
          actorGuestId: input.deletedByGuestId ?? null,
          targetMessageId: messageId,
          reason: input.reason,
          newValue: { deletionReason: input.reason },
          correlationId: input.correlationId,
        },
      });

      return { row: after, changed: true, recipientKeys };
    };

    return tx !== undefined ? run(tx) : this.prisma.$transaction(run);
  }

  /** Moderation delete (US7, FR-020): default-deny; tombstones; records; broadcasts. */
  async moderateDelete(input: {
    sessionToken: string;
    meetingId: string;
    messageId: string;
    reason?: string;
    hard?: boolean;
    correlationId: string;
  }): Promise<ChatMessageDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.chat.requireLiveSession(principal);
    const channel = await this.chat.ensureChannel(principal, session);
    const policy = await this.chat.ensurePolicy(principal, channel);
    const role = await this.chat.resolveRole(principal, session);

    const target = await this.prisma.chatMessage.findFirst({
      where: {
        id: input.messageId,
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
      },
      include: { recipients: true },
    });
    if (target === null) throw notFound();

    // If already tombstoned, a re-delete is an idempotent no-op (return as-is).
    if (target.state === 'TOMBSTONED') {
      return toChatMessage(target, { recipients: target.recipients });
    }

    const isAuthor = target.authorResolvedIdentityKey === principal.resolvedIdentityKey;
    // Default-deny (FR-020): host always; assistant per policy (assistants moderate
    // when announce policy widens their authority); the author may self-delete.
    const allowed =
      role === 'HOST' ||
      (role === 'ASSISTANT' && policy.announceMode === 'HOST_AND_ASSISTANT') ||
      isAuthor;
    if (!allowed) {
      await this.chat.recordModerationDenied(principal, channel, session, {
        eventType: 'DELETE_DENIED',
        reason: 'not_permitted',
        targetMessageId: input.messageId,
        correlationId: input.correlationId,
      });
      await this.audit.record(
        ChatEvents.deleteDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          messageId: input.messageId,
          reason: 'not_permitted',
          correlationId: input.correlationId,
        }),
      );
      throw deleteNotPermitted();
    }

    const reason: DeletionReason =
      input.hard === true ? 'ADMIN_HARD' : isAuthor && role !== 'HOST' ? 'SELF' : 'MODERATION';

    const outcome = await this.tombstone(input.messageId, {
      reason,
      deletedByType: principal.auditActor.actorType,
      deletedByAccountId: principal.accountId,
      deletedByGuestId: principal.guestIdentityId,
      correlationId: input.correlationId,
      actor: principal.auditActor,
    });

    await this.audit.record(
      ChatEvents.messageDeleted({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        messageId: input.messageId,
        deletionReason: reason,
        correlationId: input.correlationId,
      }),
    );
    this.realtime.chatDeleted(
      principal.meetingId,
      outcome.recipientKeys,
      toChatDeletedPayload(outcome.row),
    );
    // Re-fetch with recipients so the response carries the parties for a PRIVATE.
    const withParties = await this.prisma.chatMessage.findUniqueOrThrow({
      where: { id: input.messageId },
      include: { recipients: true },
    });
    return toChatMessage(withParties, { recipients: withParties.recipients });
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function deleteNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'DELETE_NOT_PERMITTED',
    'You are not permitted to delete this message',
  );
}
