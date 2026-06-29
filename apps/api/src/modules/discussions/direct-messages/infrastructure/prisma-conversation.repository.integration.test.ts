import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaConversationRepository } from './prisma-conversation.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * Review H6 — the inbox read was rewritten set-based (keyset pagination + a DISTINCT ON last-message
 * batch + a single COUNT for unread). This exercises the repository directly to prove the rewrite keeps
 * the original semantics: newest-first ordering, the cursor, the other participant + last message, and
 * the unread count.
 */
describe.skipIf(!hasTestDb)('PrismaConversationRepository.listInbox/unreadCount (H6)', () => {
  const db = createTestClient();
  const repo = new PrismaConversationRepository();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const base = Date.UTC(2026, 0, 1);

  /** Seed a conversation `n` ticks old, between `me` and a fresh other, with one message + the viewer's read mark. */
  async function seedConvo(
    tenantId: string,
    me: string,
    n: number,
    opts: { read: boolean },
  ): Promise<{ id: string; other: string }> {
    const other = randomUUID();
    const createdAt = new Date(base + n * 1000);
    const lastMessageAt = new Date(base + n * 1000 + 500);
    const convo = await db.directConversation.create({
      data: { tenantId, participantKey: randomUUID(), createdAt, lastMessageAt },
    });
    await db.conversationParticipant.createMany({
      data: [
        {
          tenantId,
          conversationId: convo.id,
          memberId: me,
          lastReadAt: opts.read ? lastMessageAt : null,
        },
        { tenantId, conversationId: convo.id, memberId: other, lastReadAt: null },
      ],
    });
    await db.directMessage.create({
      data: {
        tenantId,
        conversationId: convo.id,
        senderId: other,
        body: `hello-${n}`,
        createdAt: lastMessageAt,
      },
    });
    return { id: convo.id, other };
  }

  it('pages newest-first via the keyset cursor, with the other participant + last message', async () => {
    const tenantId = randomUUID();
    const me = randomUUID();
    const c1 = await seedConvo(tenantId, me, 1, { read: true });
    const c2 = await seedConvo(tenantId, me, 2, { read: false });
    const c3 = await seedConvo(tenantId, me, 3, { read: false });

    const page1 = await repo.listInbox(tenantId, me, null, 2);
    expect(page1.map((r) => r.conversationId)).toEqual([c3.id, c2.id]); // newest createdAt first
    expect(page1[0]!.otherParticipantId).toBe(c3.other);
    expect(page1[0]!.lastMessage).toBe('hello-3');

    const cursor = { createdAt: page1[1]!.createdAt.toISOString(), id: page1[1]!.conversationId };
    const page2 = await repo.listInbox(tenantId, me, cursor, 2);
    expect(page2.map((r) => r.conversationId)).toEqual([c1.id]); // no overlap, completes the inbox
    expect(page2[0]!.lastMessage).toBe('hello-1');
  });

  it('unreadCount counts only conversations with activity newer than the viewer’s lastReadAt', async () => {
    const tenantId = randomUUID();
    const me = randomUUID();
    await seedConvo(tenantId, me, 1, { read: true }); // read → not counted
    await seedConvo(tenantId, me, 2, { read: false }); // unread
    await seedConvo(tenantId, me, 3, { read: false }); // unread
    expect(await repo.unreadCount(tenantId, me)).toBe(2);
  });

  it('is tenant-scoped — another tenant’s conversation with the same memberId is invisible', async () => {
    const me = randomUUID();
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    await seedConvo(tenantA, me, 1, { read: false });
    await seedConvo(tenantB, me, 2, { read: false }); // same memberId, different tenant
    expect((await repo.listInbox(tenantA, me, null, 50)).length).toBe(1);
    expect(await repo.unreadCount(tenantA, me)).toBe(1);
  });
});
