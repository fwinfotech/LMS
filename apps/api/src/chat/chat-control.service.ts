import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ChatChannel, ChatPolicy, MediaSession, PrismaClient } from '@repo/database';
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
import {
  TEMPLATE_CHAT_POLICY_PORT,
  type TemplateChatPolicyPort,
} from './template-chat-policy.port.js';
import { ChatService, type ChatPrincipal } from './chat.service.js';
import { toChatPolicy, toChatStateDelta } from './chat.mappers.js';
import type {
  ChatPolicyDto,
  ChatStaffConfigDto,
} from './dto/chat.dto.js';

/**
 * T032/T043/T044 — the room chat-control LWW state service (US2/US4). Owns the
 * host-authoritative announce/private policy, the pin (set/replace/unpin, LWW —
 * concurrent co-host writes converge deterministically, FR-028), and the
 * canned/compliance read. Host-only controls re-check the host signal server-side
 * (default-deny + recorded). Raw PrismaClient org-claim scoping (the 004/005 split).
 * The principal/channel/policy helpers are reused from ChatService.
 */
@Injectable()
export class ChatControlService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly chat: ChatService,
    private readonly audit: AuditRecorder,
    @Inject(SESSION_REALTIME_PORT) private readonly realtime: SessionRealtimePort,
    @Inject(TEMPLATE_CHAT_POLICY_PORT)
    private readonly templatePolicy: TemplateChatPolicyPort,
  ) {}

  /** Set the announce/private policy (US2, FR-007/FR-011): host-only, guarded LWW. */
  async setPolicy(input: {
    sessionToken: string;
    meetingId: string;
    announceMode?: 'HOST_ONLY' | 'HOST_AND_ASSISTANT';
    allowHostParticipantPrivate?: boolean;
    allowAssistantParticipantPrivate?: boolean;
    correlationId: string;
  }): Promise<ChatPolicyDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.chat.requireLiveSession(principal);
    const channel = await this.chat.ensureChannel(principal, session);
    const policy = await this.chat.ensurePolicy(principal, channel);

    if (!principal.isHostToken) {
      await this.recordPolicyDenied(principal, channel, session, input.correlationId);
      throw chatPermissionDenied();
    }

    const previous = {
      announceMode: policy.announceMode,
      allowHostParticipantPrivate: policy.allowHostParticipantPrivate,
      allowAssistantParticipantPrivate: policy.allowAssistantParticipantPrivate,
    };
    const next: Prisma.ChatPolicyUpdateInput = {
      policyChangedByAccountId: principal.accountId,
      policyChangedAt: new Date(),
    };
    if (input.announceMode !== undefined) next.announceMode = input.announceMode;
    if (input.allowHostParticipantPrivate !== undefined) {
      next.allowHostParticipantPrivate = input.allowHostParticipantPrivate;
    }
    if (input.allowAssistantParticipantPrivate !== undefined) {
      next.allowAssistantParticipantPrivate =
        input.allowAssistantParticipantPrivate;
    }

    // Guarded LWW: update by id (the last writer's values win deterministically).
    await this.prisma.chatPolicy.updateMany({
      where: { id: policy.id },
      data: next,
    });
    const updated = await this.requirePolicy(policy.id);

    await this.audit.record(
      ChatEvents.policyChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousValue: previous,
        newValue: {
          announceMode: updated.announceMode,
          allowHostParticipantPrivate: updated.allowHostParticipantPrivate,
          allowAssistantParticipantPrivate:
            updated.allowAssistantParticipantPrivate,
        },
        correlationId: input.correlationId,
      }),
    );
    await this.appendModerationEvent(principal, channel, session, {
      eventType: 'POLICY_CHANGED',
      previousValue: previous,
      newValue: {
        announceMode: updated.announceMode,
        allowHostParticipantPrivate: updated.allowHostParticipantPrivate,
        allowAssistantParticipantPrivate:
          updated.allowAssistantParticipantPrivate,
      },
      correlationId: input.correlationId,
    });
    this.realtime.chatState(
      principal.meetingId,
      toChatStateDelta(principal.meetingId, updated),
    );
    return toChatPolicy(updated, input.correlationId);
  }

  /** Pin a message (US4, FR-014): host/permitted role, target must be ACTIVE, guarded LWW. */
  async pin(input: {
    sessionToken: string;
    meetingId: string;
    messageId: string;
    correlationId: string;
  }): Promise<ChatPolicyDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.chat.requireLiveSession(principal);
    const channel = await this.chat.ensureChannel(principal, session);
    const policy = await this.chat.ensurePolicy(principal, channel);

    if (!principal.isHostToken) {
      await this.recordPinDenied(principal, channel, session, input.correlationId);
      throw pinNotPermitted();
    }

    const target = await this.prisma.chatMessage.findFirst({
      where: {
        id: input.messageId,
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
      },
    });
    if (target === null) throw notFound();
    if (target.state === 'TOMBSTONED') throw invalidChatState('Cannot pin a deleted message');

    const previousPinnedMessageId = policy.pinnedMessageId;
    await this.prisma.chatPolicy.updateMany({
      where: { id: policy.id },
      data: {
        pinnedMessageId: input.messageId,
        pinnedByAccountId: principal.accountId,
        pinnedAt: new Date(),
      },
    });
    const updated = await this.requirePolicy(policy.id);

    await this.audit.record(
      ChatEvents.pinned({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        messageId: input.messageId,
        previousPinnedMessageId,
        correlationId: input.correlationId,
      }),
    );
    await this.appendModerationEvent(principal, channel, session, {
      eventType: 'MESSAGE_PINNED',
      targetMessageId: input.messageId,
      previousValue: { pinnedMessageId: previousPinnedMessageId },
      newValue: { pinnedMessageId: input.messageId },
      correlationId: input.correlationId,
    });
    this.realtime.chatState(
      principal.meetingId,
      toChatStateDelta(principal.meetingId, updated),
    );
    return toChatPolicy(updated, input.correlationId);
  }

  /** Unpin (US4, FR-014): host-only, idempotent no-op when nothing pinned. */
  async unpin(input: {
    sessionToken: string;
    meetingId: string;
    correlationId: string;
  }): Promise<ChatPolicyDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    const session = await this.chat.requireLiveSession(principal);
    const channel = await this.chat.ensureChannel(principal, session);
    const policy = await this.chat.ensurePolicy(principal, channel);

    if (!principal.isHostToken) {
      await this.recordPinDenied(principal, channel, session, input.correlationId);
      throw pinNotPermitted();
    }

    const previousPinnedMessageId = policy.pinnedMessageId;
    if (previousPinnedMessageId === null) {
      // Idempotent no-op: nothing pinned.
      return toChatPolicy(policy, input.correlationId);
    }
    await this.prisma.chatPolicy.updateMany({
      where: { id: policy.id },
      data: { pinnedMessageId: null, pinnedByAccountId: principal.accountId, pinnedAt: new Date() },
    });
    const updated = await this.requirePolicy(policy.id);

    await this.audit.record(
      ChatEvents.unpinned({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousPinnedMessageId,
        newPinnedMessageId: null,
        correlationId: input.correlationId,
      }),
    );
    await this.appendModerationEvent(principal, channel, session, {
      eventType: 'MESSAGE_UNPINNED',
      targetMessageId: previousPinnedMessageId,
      previousValue: { pinnedMessageId: previousPinnedMessageId },
      newValue: { pinnedMessageId: null },
      correlationId: input.correlationId,
    });
    this.realtime.chatState(
      principal.meetingId,
      toChatStateDelta(principal.meetingId, updated),
    );
    return toChatPolicy(updated, input.correlationId);
  }

  /**
   * Clear the pin if `messageId` is the pinned message, in the caller's `tx`
   * (used by the tombstone path so tombstoning the pinned message clears the pin
   * in the SAME transaction, FR-014). Records chat.unpinned + a moderation row.
   * Returns whether the pin was cleared (so the caller can publish a chat:state).
   */
  async clearPinIfTargeted(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      chatChannelId: string;
      mediaSessionId: string;
      meetingId: string;
      messageId: string;
      actor: MediaActor;
      correlationId: string;
    },
  ): Promise<boolean> {
    const cleared = await tx.chatPolicy.updateMany({
      where: {
        chatChannel: { id: input.chatChannelId },
        pinnedMessageId: input.messageId,
      },
      data: { pinnedMessageId: null, pinnedAt: new Date() },
    });
    if (cleared.count === 0) return false;
    await tx.chatModerationEvent.create({
      data: {
        organizationId: input.organizationId,
        chatChannelId: input.chatChannelId,
        mediaSessionId: input.mediaSessionId,
        meetingId: input.meetingId,
        eventType: 'MESSAGE_UNPINNED',
        actorType: input.actor.actorType,
        actorAccountId:
          input.actor.actorType === 'ACCOUNT' ? input.actor.actorAccountId : null,
        actorGuestId:
          input.actor.actorType === 'GUEST' ? input.actor.actorGuestId : null,
        targetMessageId: input.messageId,
        previousValue: { pinnedMessageId: input.messageId },
        newValue: { pinnedMessageId: null },
        correlationId: input.correlationId,
      },
    });
    // The pin being cleared is a trust-relevant state change (Article XIV):
    // emit chat.unpinned in the SAME tx so deleting a pinned message is audited
    // exactly like an explicit unpin (FR-014). Without this the audit trail would
    // show the message deleted but silently lose the fact that it was unpinned.
    await this.audit.record(
      ChatEvents.unpinned({
        organizationId: input.organizationId,
        actor: input.actor,
        mediaSessionId: input.mediaSessionId,
        previousPinnedMessageId: input.messageId,
        newPinnedMessageId: null,
        correlationId: input.correlationId,
      }),
      tx,
    );
    return true;
  }

  /** Read canned/compliance content (US4, FR-015): staff tokens only; participants get empty sets. */
  async getStaffConfig(input: {
    sessionToken: string;
    meetingId: string;
  }): Promise<ChatStaffConfigDto> {
    const principal = await this.chat.resolvePrincipal(input.sessionToken);
    if (principal.meetingId !== input.meetingId) throw notFound();
    await this.chat.requireMeeting(principal);
    const session = await this.chat.findSession(principal);
    const role = await this.chat.resolveRole(principal, session);
    if (role !== 'HOST' && role !== 'ASSISTANT') {
      return { cannedMessages: [], compliancePrompts: [] };
    }
    const template = await this.templatePolicy.defaultPolicyFor(
      principal.meetingId,
    );
    return {
      cannedMessages: template.cannedMessages.map((m) => ({
        id: m.id,
        label: m.label,
        body: m.body,
        scope: m.scope,
      })),
      compliancePrompts: template.compliancePrompts.map((p) => ({
        id: p.id,
        label: p.label,
        body: p.body,
        scope: p.scope,
      })),
    };
  }

  // --- internals --------------------------------------------------------------

  private async requirePolicy(id: string): Promise<ChatPolicy> {
    const policy = await this.prisma.chatPolicy.findUnique({ where: { id } });
    if (policy === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_CHAT_STATE',
        'Chat policy disappeared',
      );
    }
    return policy;
  }

  private async appendModerationEvent(
    principal: ChatPrincipal,
    channel: ChatChannel,
    session: MediaSession,
    input: {
      eventType:
        | 'POLICY_CHANGED'
        | 'MESSAGE_PINNED'
        | 'MESSAGE_UNPINNED';
      targetMessageId?: string;
      previousValue?: Readonly<Record<string, unknown>>;
      newValue?: Readonly<Record<string, unknown>>;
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
        previousValue: (input.previousValue ?? null) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        newValue: (input.newValue ?? null) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        correlationId: input.correlationId,
      },
    });
  }

  private async recordPolicyDenied(
    principal: ChatPrincipal,
    channel: ChatChannel,
    session: MediaSession,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.chatModerationEvent.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType: 'POLICY_CHANGED',
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        reason: 'not_host',
        newValue: { reason: 'not_host', attemptedAction: 'set_policy' },
        correlationId,
      },
    });
    await this.audit.record(
      ChatEvents.policyChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousValue: { denied: true },
        newValue: { reason: 'not_host', attemptedAction: 'set_policy' },
        correlationId,
      }),
    );
  }

  private async recordPinDenied(
    principal: ChatPrincipal,
    channel: ChatChannel,
    session: MediaSession,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.chatModerationEvent.create({
      data: {
        organizationId: principal.organizationId,
        chatChannelId: channel.id,
        mediaSessionId: session.id,
        meetingId: principal.meetingId,
        eventType: 'POLICY_CHANGED',
        actorType: principal.auditActor.actorType,
        actorAccountId: principal.accountId,
        actorGuestId: principal.guestIdentityId,
        reason: 'not_host',
        newValue: { reason: 'not_host', attemptedAction: 'pin' },
        correlationId,
      },
    });
    await this.audit.record(
      ChatEvents.policyChanged({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        mediaSessionId: session.id,
        previousValue: { denied: true },
        newValue: { reason: 'not_host', attemptedAction: 'pin' },
        correlationId,
      }),
    );
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function chatPermissionDenied(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'CHAT_PERMISSION_DENIED',
    'You are not permitted to change the chat policy',
  );
}

function pinNotPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'PIN_NOT_PERMITTED',
    'You are not permitted to pin messages',
  );
}

function invalidChatState(message: string): AppException {
  return new AppException(HttpStatus.CONFLICT, 'INVALID_CHAT_STATE', message);
}
