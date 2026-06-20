import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  ConversationRepository,
  ConversationRow,
  DirectMessageRow,
  InboxRow,
} from '../../domain/ports';

const db = () => getClient('primary');

type Tx = Prisma.TransactionClient;

/**
 * 049 — the private DM store. `send` create-or-continues the (tenant, participantKey) conversation, seeds
 * exactly two participant rows on first contact, appends the message, bumps `lastMessageAt`, and emits
 * `discussion.dm.sent` to the 003 outbox — all in one tx (INV-4/INV-10). The unique key makes the pair
 * idempotent under a race (P2002 → re-read the winner). Reads are keyset-paged; markRead idempotently
 * advances the member's `lastReadAt` to the conversation's latest message time.
 */
@Injectable()
export class PrismaConversationRepository implements ConversationRepository {
  async findById(tenantId: string, conversationId: string): Promise<ConversationRow | null> {
    const c = await db().directConversation.findFirst({ where: { id: conversationId, tenantId } });
    return c
      ? {
          id: c.id,
          tenantId: c.tenantId,
          participantKey: c.participantKey,
          lastMessageAt: c.lastMessageAt,
          createdAt: c.createdAt,
        }
      : null;
  }

  async participantIds(tenantId: string, conversationId: string): Promise<string[]> {
    const rows = await db().conversationParticipant.findMany({
      where: { tenantId, conversationId },
      select: { memberId: true },
    });
    return rows.map((r) => r.memberId);
  }

  async send(input: {
    tenantId: string;
    senderId: string;
    recipientId: string;
    participantKey: string;
    conversationId: string;
    messageId: string;
    body: string;
    createdAt: Date;
  }): Promise<{ conversationId: string; messageId: string }> {
    return db().$transaction(async (tx) => {
      const conversationId = await this.ensureConversation(tx, input);
      await tx.directMessage.create({
        data: {
          id: input.messageId,
          tenantId: input.tenantId,
          conversationId,
          senderId: input.senderId,
          body: input.body,
          createdAt: input.createdAt,
        },
      });
      await tx.directConversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: input.createdAt },
      });
      // The sender has implicitly "read" their own message — advance their lastReadAt so they never see
      // their own send as unread (FR-006); the recipient's read state is untouched.
      await tx.conversationParticipant.updateMany({
        where: { tenantId: input.tenantId, conversationId, memberId: input.senderId },
        data: { lastReadAt: input.createdAt },
      });
      // INV-10: the recipient notification is produced ONLY via this outbox event (deduped by sourceId).
      await appendToOutbox(
        tx,
        {
          name: 'discussion.dm.sent',
          occurredAt: input.createdAt,
          tenantId: input.tenantId,
          payload: {
            tenantId: input.tenantId,
            conversationId,
            messageId: input.messageId,
            senderId: input.senderId,
            recipientId: input.recipientId,
            sourceId: `discussion.dm.sent:${input.messageId}:${input.recipientId}`,
          },
        },
        {
          aggregateType: 'DirectConversation',
          aggregateId: conversationId,
          tenantId: input.tenantId,
        },
      );
      return { conversationId, messageId: input.messageId };
    });
  }

  /** Get-or-create the one conversation for the pair; seeds two participant rows on creation. */
  private async ensureConversation(
    tx: Tx,
    input: {
      tenantId: string;
      senderId: string;
      recipientId: string;
      participantKey: string;
      conversationId: string;
      createdAt: Date;
    },
  ): Promise<string> {
    const existing = await tx.directConversation.findUnique({
      where: {
        tenantId_participantKey: {
          tenantId: input.tenantId,
          participantKey: input.participantKey,
        },
      },
    });
    if (existing) return existing.id;
    try {
      await tx.directConversation.create({
        data: {
          id: input.conversationId,
          tenantId: input.tenantId,
          participantKey: input.participantKey,
          createdAt: input.createdAt,
        },
      });
      await tx.conversationParticipant.createMany({
        data: [input.senderId, input.recipientId].map((memberId) => ({
          id: randomUUID(),
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          memberId,
        })),
      });
      return input.conversationId;
    } catch (e) {
      // lost the unique (tenant, participantKey) race — return the winner (INV-4: one per pair).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await tx.directConversation.findUnique({
          where: {
            tenantId_participantKey: {
              tenantId: input.tenantId,
              participantKey: input.participantKey,
            },
          },
        });
        if (winner) return winner.id;
      }
      throw e;
    }
  }

  async listInbox(
    tenantId: string,
    memberId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<InboxRow[]> {
    // The member's (non-archived) conversation memberships, paged newest-activity-first by createdAt.
    const memberships = await db().conversationParticipant.findMany({
      where: { tenantId, memberId, archivedAt: null },
      include: { conversation: true },
    });
    // Sort by conversation createdAt desc (stable id tie-break) and apply the keyset cursor in memory —
    // the inbox is bounded per member and this keeps the read free of a raw correlated subquery.
    const sorted = memberships
      .map((m) => ({ membership: m, convo: m.conversation }))
      .sort((a, b) => {
        const t = b.convo.createdAt.getTime() - a.convo.createdAt.getTime();
        return t !== 0 ? t : b.convo.id < a.convo.id ? -1 : 1;
      });
    const after = pos
      ? sorted.filter(
          ({ convo }) =>
            convo.createdAt.getTime() < new Date(pos.createdAt).getTime() ||
            (convo.createdAt.getTime() === new Date(pos.createdAt).getTime() && convo.id < pos.id),
        )
      : sorted;
    const slice = after.slice(0, take);
    const result: InboxRow[] = [];
    for (const { membership, convo } of slice) {
      const other = await db().conversationParticipant.findFirst({
        where: { tenantId, conversationId: convo.id, memberId: { not: memberId } },
        select: { memberId: true },
      });
      const last = await db().directMessage.findFirst({
        where: { tenantId, conversationId: convo.id, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      result.push({
        conversationId: convo.id,
        otherParticipantId: other?.memberId ?? '',
        lastMessage: last ? (last.removedAt ? null : last.body) : null,
        lastMessageAt: convo.lastMessageAt,
        lastReadAt: membership.lastReadAt,
        createdAt: convo.createdAt,
      });
    }
    return result;
  }

  async listMessages(
    tenantId: string,
    conversationId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<DirectMessageRow[]> {
    const rows = await db().directMessage.findMany({
      where: {
        tenantId,
        conversationId,
        deletedAt: null,
        ...(pos
          ? {
              OR: [
                { createdAt: { gt: new Date(pos.createdAt) } },
                { createdAt: new Date(pos.createdAt), id: { gt: pos.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
    return rows.map((m) => ({
      id: m.id,
      tenantId: m.tenantId,
      conversationId: m.conversationId,
      senderId: m.senderId,
      body: m.body,
      createdAt: m.createdAt,
      editedAt: m.editedAt,
      removedAt: m.removedAt,
    }));
  }

  async markRead(
    tenantId: string,
    conversationId: string,
    memberId: string,
    readAt: Date,
  ): Promise<void> {
    const convo = await db().directConversation.findFirst({
      where: { id: conversationId, tenantId },
    });
    // Advance to the conversation's latest activity (idempotent — re-calling sets the same value).
    const target = convo?.lastMessageAt ?? readAt;
    await db().conversationParticipant.updateMany({
      where: { tenantId, conversationId, memberId },
      data: { lastReadAt: target },
    });
  }

  async unreadCount(tenantId: string, memberId: string): Promise<number> {
    const memberships = await db().conversationParticipant.findMany({
      where: { tenantId, memberId, archivedAt: null },
      include: { conversation: true },
    });
    let count = 0;
    for (const m of memberships) {
      const lastMsg = m.conversation.lastMessageAt;
      if (lastMsg != null && (m.lastReadAt == null || lastMsg.getTime() > m.lastReadAt.getTime()))
        count += 1;
    }
    return count;
  }

  async findMessage(tenantId: string, messageId: string): Promise<DirectMessageRow | null> {
    const m = await db().directMessage.findFirst({
      where: { id: messageId, tenantId, deletedAt: null },
    });
    return m
      ? {
          id: m.id,
          tenantId: m.tenantId,
          conversationId: m.conversationId,
          senderId: m.senderId,
          body: m.body,
          createdAt: m.createdAt,
          editedAt: m.editedAt,
          removedAt: m.removedAt,
        }
      : null;
  }

  async markMessageEdited(
    tenantId: string,
    messageId: string,
    editedAt: Date,
    body: string,
  ): Promise<void> {
    await db().directMessage.updateMany({
      where: { id: messageId, tenantId },
      data: { body, editedAt },
    });
  }

  async markMessageRemoved(tenantId: string, messageId: string, removedAt: Date): Promise<void> {
    await db().directMessage.updateMany({
      where: { id: messageId, tenantId },
      data: { removedAt },
    });
  }
}
