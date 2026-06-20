import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('049 schema/migration invariants', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a 022-shaped post (no parent/state) backfills as a depth=0 top-level visible post', async () => {
    const tenantId = randomUUID();
    const threadId = randomUUID();
    await db.discussionThread.create({
      data: { id: threadId, tenantId, courseId: randomUUID(), authorId: randomUUID(), title: 'T' },
    });
    const id = randomUUID();
    await db.discussionPost.create({
      data: { id, tenantId, threadId, authorId: randomUUID(), body: 'hi' },
    });
    const row = await db.discussionPost.findUniqueOrThrow({ where: { id } });
    expect(row.parentPostId).toBeNull();
    expect(row.depth).toBe(0);
    expect(row.hiddenAt).toBeNull();
    expect(row.removedAt).toBeNull();
    expect(row.deletedAt).toBeNull();
  });

  it('(tenant, participantKey) is unique — a second conversation for the same pair is rejected', async () => {
    const tenantId = randomUUID();
    const key = [randomUUID(), randomUUID()].sort().join(':');
    await db.directConversation.create({
      data: { id: randomUUID(), tenantId, participantKey: key },
    });
    await expect(
      db.directConversation.create({ data: { id: randomUUID(), tenantId, participantKey: key } }),
    ).rejects.toThrow();
  });

  it('(tenant, reporter, targetType, targetId) is unique — a duplicate report is rejected', async () => {
    const tenantId = randomUUID();
    const reporterId = randomUUID();
    const targetId = randomUUID();
    await db.abuseReport.create({
      data: { id: randomUUID(), tenantId, reporterId, targetType: 'post', targetId, reason: 'x' },
    });
    await expect(
      db.abuseReport.create({
        data: { id: randomUUID(), tenantId, reporterId, targetType: 'post', targetId, reason: 'y' },
      }),
    ).rejects.toThrow();
  });

  it('moderation_action is append-only: UPDATE and DELETE are rejected by the trigger', async () => {
    const tenantId = randomUUID();
    const id = randomUUID();
    await db.moderationAction.create({
      data: {
        id,
        tenantId,
        moderatorId: randomUUID(),
        targetType: 'post',
        targetId: randomUUID(),
        action: 'hide',
      },
    });
    await expect(
      db.$executeRawUnsafe(`UPDATE "moderation_action" SET reason = 'x' WHERE id = '${id}'`),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.$executeRawUnsafe(`DELETE FROM "moderation_action" WHERE id = '${id}'`),
    ).rejects.toThrow(/append-only/);
  });
});
