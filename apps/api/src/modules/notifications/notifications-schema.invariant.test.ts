import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 033 — schema-level dedup/isolation invariants. The unique constraints are the at-most-once anchors the
 * pipeline relies on: a duplicate per-channel attempt, a duplicate reminder lead, and a duplicate
 * suppression entry are all rejected by the DB; and the platform-default template (tenant_id NULL) resolves
 * when no tenant override exists.
 */
describe.skipIf(!hasTestDb)('033 notifications schema invariants', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('DeliveryAttempt (tenant,recipient,sourceEventId,channel) is unique (INV-1 anchor)', async () => {
    const base = {
      tenantId: randomUUID(),
      recipientId: randomUUID(),
      sourceEventId: 'event:e1:r1',
      category: 'announcements',
      channel: 'email',
      status: 'queued',
    };
    await db.deliveryAttempt.create({ data: { id: randomUUID(), ...base } });
    await expect(
      db.deliveryAttempt.create({ data: { id: randomUUID(), ...base } }),
    ).rejects.toThrow();
  });

  it('ReminderSchedule (tenant,recipient,assessment,leadTime) is unique (INV-6 anchor)', async () => {
    const base = {
      tenantId: randomUUID(),
      recipientId: randomUUID(),
      assessmentId: randomUUID(),
      dueAt: new Date(),
      leadTime: 'h24',
      fireAt: new Date(),
    };
    await db.reminderSchedule.create({ data: { id: randomUUID(), ...base } });
    await expect(
      db.reminderSchedule.create({ data: { id: randomUUID(), ...base } }),
    ).rejects.toThrow();
  });

  it('SuppressionEntry (tenant,channel,address) is unique (INV-5 anchor)', async () => {
    const base = {
      tenantId: randomUUID(),
      channel: 'email',
      address: 'x@x.io',
      reason: 'hard_bounce',
    };
    await db.suppressionEntry.create({ data: { id: randomUUID(), ...base } });
    await expect(
      db.suppressionEntry.create({ data: { id: randomUUID(), ...base } }),
    ).rejects.toThrow();
  });

  it('a platform-default template (tenant_id NULL) resolves when no tenant override exists', async () => {
    await db.notificationTemplate.create({
      data: {
        id: randomUUID(),
        tenantId: null,
        category: 'announcements',
        locale: 'en',
        channel: 'in_app',
        titlePattern: '{title}',
        bodyPattern: '{body}',
      },
    });
    const resolved = await db.notificationTemplate.findFirst({
      where: { tenantId: null, category: 'announcements', locale: 'en', channel: 'in_app' },
    });
    expect(resolved?.titlePattern).toBe('{title}');
  });
});
