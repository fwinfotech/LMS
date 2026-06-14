import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { NotificationsService } from './notifications.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new NotificationsService({ uuid: () => randomUUID() }, { now: () => new Date() });
const who = (tenantId: string, accountId: string): Principal => ({
  accountId,
  tenantId,
  role: 'learner',
});

describe.skipIf(!hasTestDb)('notifications (integration + invariant)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('delivers, lists, counts unread, and marks read for the recipient', async () => {
    const tenantId = randomUUID();
    const recipient = randomUUID();
    const me = who(tenantId, recipient);
    const { id } = await svc.notify({
      tenantId,
      recipientId: recipient,
      type: 'enrolled',
      title: 'Welcome',
    });

    expect((await svc.unreadCount(me)).count).toBe(1);
    expect((await svc.listMine(me, true)).map((n) => n.title)).toEqual(['Welcome']);
    await svc.markRead(me, id);
    expect((await svc.unreadCount(me)).count).toBe(0);
  });

  it('a notification is only visible to its recipient + tenant (Art. IV)', async () => {
    const tenantId = randomUUID();
    const recipient = randomUUID();
    await svc.notify({ tenantId, recipientId: recipient, type: 't', title: 'Hi' });

    expect(await svc.listMine(who(tenantId, randomUUID()), false)).toHaveLength(0); // other recipient
    expect(await svc.listMine(who(randomUUID(), recipient), false)).toHaveLength(0); // other tenant
  });
});
