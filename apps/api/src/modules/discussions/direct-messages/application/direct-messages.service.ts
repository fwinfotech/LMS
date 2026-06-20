import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../../common/tokens';
import type { Principal } from '../../../auth/application/policy.service';
import { atLeast } from '../../../auth/domain/role';
import { DiscussionSettingsService } from '../../application/discussion-settings.service';
import { DmContactabilityPolicy } from '../../application/dm-contactability.policy';
import { CONVERSATION_REPOSITORY } from '../../discussions.tokens';
import { clampLimit, decodeCursor, encodeCursor, type Page } from '../../domain/cursor';
import { DmNotPermittedError, EditWindowClosedError } from '../../domain/errors';
import type { ConversationRepository, DirectMessageRow } from '../../domain/ports';
import { ParticipantKey } from '../../domain/value-objects';

const TOMBSTONE = '[removed]';

export interface InboxItem {
  conversationId: string;
  otherParticipantId: string;
  lastMessage: string | null;
  lastMessageAt: string | null;
  unread: boolean;
}

export interface DirectMessageNode {
  id: string;
  senderId: string;
  body: string;
  editedAt: string | null;
  removed: boolean;
  createdAt: string;
}

/**
 * 049 — the private one-to-one DM inbox. Sends are gated server-side, fail-closed, on every call
 * (INV-6); a refused send creates nothing. Reads are restricted to the two participants plus an
 * org-admin under policy (INV-5). markRead is idempotent (FR-006). The recipient is notified via the
 * outbox `DirectMessageSent` event (INV-10) — this service never calls notifications directly.
 */
@Injectable()
export class DirectMessagesService {
  constructor(
    @Inject(CONVERSATION_REPOSITORY) private readonly repo: ConversationRepository,
    private readonly contactability: DmContactabilityPolicy,
    private readonly settings: DiscussionSettingsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async send(
    actor: Principal,
    recipientId: string,
    body: string,
  ): Promise<{ conversationId: string; messageId: string }> {
    const { dmScope } = await this.settings.effective(actor.tenantId);
    const allowed = await this.contactability.canMessage(
      actor.tenantId,
      actor.accountId,
      recipientId,
      dmScope,
    );
    // INV-6 fail-closed: refuse BEFORE any write — no conversation, no message is created.
    if (!allowed) throw new DmNotPermittedError();

    const result = await this.repo.send({
      tenantId: actor.tenantId,
      senderId: actor.accountId,
      recipientId,
      participantKey: ParticipantKey.of(actor.accountId, recipientId),
      conversationId: this.ids.uuid(),
      messageId: this.ids.uuid(),
      body,
      createdAt: this.clock.now(),
    });
    return result;
  }

  async listInbox(
    actor: Principal,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<Page<InboxItem>> {
    const limit = clampLimit(opts.limit);
    const pos = decodeCursor(opts.cursor);
    const rows = await this.repo.listInbox(actor.tenantId, actor.accountId, pos, limit + 1);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        conversationId: r.conversationId,
        otherParticipantId: r.otherParticipantId,
        lastMessage: r.lastMessage,
        lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
        unread:
          r.lastMessageAt != null &&
          (r.lastReadAt == null || r.lastMessageAt.getTime() > r.lastReadAt.getTime()),
      })),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.conversationId })
          : null,
    };
  }

  async unreadCount(actor: Principal): Promise<{ count: number }> {
    return { count: await this.repo.unreadCount(actor.tenantId, actor.accountId) };
  }

  async listMessages(
    actor: Principal,
    conversationId: string,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<Page<DirectMessageNode>> {
    await this.assertReader(actor, conversationId);
    const limit = clampLimit(opts.limit);
    const pos = decodeCursor(opts.cursor);
    const rows = await this.repo.listMessages(actor.tenantId, conversationId, pos, limit + 1);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((m) => this.toNode(m)),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }

  async markRead(actor: Principal, conversationId: string): Promise<void> {
    await this.assertParticipantOnly(actor, conversationId);
    await this.repo.markRead(actor.tenantId, conversationId, actor.accountId, this.clock.now());
  }

  async editMessage(
    actor: Principal,
    messageId: string,
    body: string,
  ): Promise<{ id: string; editedAt: string }> {
    const msg = await this.repo.findMessage(actor.tenantId, messageId);
    if (!msg) throw new NotFoundError('Message not found');
    if (msg.senderId !== actor.accountId) throw new ForbiddenError('Not the author');
    const { editWindowMinutes } = await this.settings.effective(actor.tenantId);
    const now = this.clock.now();
    if (now.getTime() - msg.createdAt.getTime() > editWindowMinutes * 60_000)
      throw new EditWindowClosedError();
    await this.repo.markMessageEdited(actor.tenantId, messageId, now, body);
    return { id: messageId, editedAt: now.toISOString() };
  }

  async deleteMessage(actor: Principal, messageId: string): Promise<void> {
    const msg = await this.repo.findMessage(actor.tenantId, messageId);
    if (!msg) throw new NotFoundError('Message not found');
    if (msg.senderId !== actor.accountId) throw new ForbiddenError('Not the author');
    const now = this.clock.now();
    await this.repo.markMessageRemoved(actor.tenantId, messageId, now);
    await this.audit.record({
      action: 'discussion.dm.deleted',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'direct_message',
      resourceId: messageId,
      occurredAt: now,
    });
  }

  private toNode(m: DirectMessageRow): DirectMessageNode {
    const removed = m.removedAt != null;
    return {
      id: m.id,
      senderId: m.senderId,
      body: removed ? TOMBSTONE : m.body,
      editedAt: m.editedAt?.toISOString() ?? null,
      removed,
      createdAt: m.createdAt.toISOString(),
    };
  }

  /** Read access: the two participants, OR an org-admin acting under policy (INV-5). */
  private async assertReader(actor: Principal, conversationId: string): Promise<void> {
    const convo = await this.repo.findById(actor.tenantId, conversationId);
    if (!convo) throw new NotFoundError('Conversation not found');
    if (atLeast(actor.role, 'org_admin')) return;
    const ids = await this.repo.participantIds(actor.tenantId, conversationId);
    if (!ids.includes(actor.accountId)) throw new ForbiddenError('Not a participant');
  }

  /** markRead is participant-only (an admin reading does not advance someone else's read state). */
  private async assertParticipantOnly(actor: Principal, conversationId: string): Promise<void> {
    const convo = await this.repo.findById(actor.tenantId, conversationId);
    if (!convo) throw new NotFoundError('Conversation not found');
    const ids = await this.repo.participantIds(actor.tenantId, conversationId);
    if (!ids.includes(actor.accountId)) throw new ForbiddenError('Not a participant');
  }
}
