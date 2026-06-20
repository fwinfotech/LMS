import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { NotificationsPiiAdapter } from './infrastructure/notifications-pii.adapter';
import { NotificationsService } from './notifications.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new NotificationsService({ uuid: () => randomUUID() }, { now: () => new Date() });
const notificationsPii = new NotificationsPiiAdapter();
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

  it('NO-PII-AFTER-ERASURE: title/body/data are redacted on erasure of the recipient (037 store `notifications`, FR-008/015)', async () => {
    const tenantId = randomUUID();
    const recipient = randomUUID();
    const { id } = await svc.notify({
      tenantId,
      recipientId: recipient,
      type: 'guardian_contact',
      title: 'Hi Ada Lovelace',
      body: 'Reach you at +91 99999 00000',
      data: { email: 'ada@x.io', phone: '+91 99999 00000' },
    });

    // the recipient's notifications are exportable with their cleartext content.
    const collected = await notificationsPii.collect(tenantId, recipient);
    expect(JSON.stringify(collected.data)).toContain('ada@x.io');

    // on erasure the free-text + JSON payload is redacted; the row is kept so counts stay consistent.
    await notificationsPii.erase(tenantId, recipient);
    const after = await db.notification.findFirst({ where: { id } });
    expect(after).not.toBeNull(); // row preserved
    expect(after?.title).toBe('');
    expect(after?.body).toBe('');
    expect(after?.data).toEqual({});
    // no fragment of the recipient's PII survives anywhere on the row.
    expect(JSON.stringify(after)).not.toContain('ada@x.io');
    expect(JSON.stringify(after)).not.toContain('Ada Lovelace');
    expect(JSON.stringify(after)).not.toContain('99999');

    // a notification for a DIFFERENT recipient in the same tenant is untouched.
    const other = randomUUID();
    const kept = await svc.notify({ tenantId, recipientId: other, type: 't', title: 'Keep me' });
    await notificationsPii.erase(tenantId, recipient);
    expect((await db.notification.findFirst({ where: { id: kept.id } }))?.title).toBe('Keep me');
  });
});
