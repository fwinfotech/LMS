import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { EventEnvelope } from '@repo/jobs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { handleNotificationEvent } from './notification-outbox-subscriber';
import { fireDueReminders, planReminders } from './reminder-tick';
import { runSendTick } from './send-tick';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 033 — end-to-end integration over the worker pipeline (the single-owner subscriber + the send/reminder
 * ticks) against local Postgres. Verifies: one in-app notification per event per recipient (idempotent on
 * redelivery), email suppressed without consent, optional-mute vs required-always-delivered, the reminder
 * fires once at its lead time, and suppression blocks a send.
 */
describe.skipIf(!hasTestDb)('033 notifications wiring (integration)', () => {
  const db = createTestClient();
  const subscriber = handleNotificationEvent(db);

  const envelope = (over: Partial<EventEnvelope> & { eventType: string }): EventEnvelope => ({
    envelopeVersion: 1,
    aggregateType: 'X',
    aggregateId: randomUUID(),
    occurredAt: new Date().toISOString(),
    payload: {},
    ...over,
  });

  const seedRecipient = async (
    tenantId: string,
    opts: { email?: string; emailVerified?: boolean; contactConsent?: boolean } = {},
  ): Promise<string> => {
    const id = randomUUID();
    await db.account.create({
      data: {
        id,
        tenantId,
        email: opts.email ?? `${id}@x.io`,
        passwordHash: 'x',
        status: 'active',
        emailVerified: opts.emailVerified ?? true,
      },
    });
    await db.userProfile.create({
      data: { id: randomUUID(), tenantId, accountId: id, displayName: 'Test' },
    });
    if (opts.contactConsent) {
      await db.consentRecord.create({
        data: {
          id: randomUUID(),
          tenantId,
          subjectId: id,
          purpose: 'contact_details',
          basis: 'consent',
          granted: true,
        },
      });
    }
    return id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('an event creates exactly one in-app notification per recipient, off the outbox', async () => {
    const tenantId = randomUUID();
    const learnerId = await seedRecipient(tenantId);
    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, courseId: randomUUID() },
      }),
    );
    const notifs = await db.notification.findMany({ where: { tenantId, recipientId: learnerId } });
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.type).toBe('enrollment.enrolled');
  });

  it('redelivering the same envelope creates no duplicate notification (INV-1)', async () => {
    const tenantId = randomUUID();
    const learnerId = await seedRecipient(tenantId);
    const env = envelope({
      eventType: 'CertificateIssued',
      tenantId,
      correlationId: randomUUID(),
      payload: { learnerId, certificateId: randomUUID(), courseId: randomUUID() },
    });
    await subscriber(env);
    await subscriber(env);
    await subscriber(env);
    expect(await db.notification.count({ where: { tenantId, recipientId: learnerId } })).toBe(1);
  });

  it('email is suppressed without consent; in-app still delivered (INV-4)', async () => {
    const tenantId = randomUUID();
    const learnerId = await seedRecipient(tenantId, { contactConsent: false });
    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, courseId: randomUUID() },
      }),
    );
    await runSendTick(db);
    const email = await db.deliveryAttempt.findFirst({
      where: { tenantId, recipientId: learnerId, channel: 'email' },
    });
    expect(email?.status).toBe('suppressed');
    expect(email?.reason).toBe('no_consent');
    expect(await db.notification.count({ where: { tenantId, recipientId: learnerId } })).toBe(1);
  });

  it('with consent + verified email the email attempt is sent', async () => {
    const tenantId = randomUUID();
    const learnerId = await seedRecipient(tenantId, { contactConsent: true, emailVerified: true });
    await subscriber(
      envelope({
        eventType: 'CertificateIssued',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, certificateId: randomUUID() },
      }),
    );
    await runSendTick(db);
    const email = await db.deliveryAttempt.findFirst({
      where: { tenantId, recipientId: learnerId, channel: 'email' },
    });
    expect(email?.status).toBe('sent');
    expect(email?.providerMessageId).not.toBeNull();
  });

  it('muting an OPTIONAL category suppresses its email; a REQUIRED category is always delivered (INV-3)', async () => {
    const tenantId = randomUUID();
    const learnerId = await seedRecipient(tenantId, { contactConsent: true });
    await db.notificationPreference.create({
      data: {
        id: randomUUID(),
        tenantId,
        recipientId: learnerId,
        category: 'badges',
        channel: 'email',
        enabled: false,
      },
    });
    await subscriber(
      envelope({
        eventType: 'BadgeAwarded',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, badge: 'streak' },
      }),
    );
    expect(
      await db.deliveryAttempt.count({
        where: { tenantId, recipientId: learnerId, channel: 'email' },
      }),
    ).toBe(0);
    expect(
      await db.notification.count({
        where: { tenantId, recipientId: learnerId, type: 'badge.awarded' },
      }),
    ).toBe(1);

    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, courseId: randomUUID() },
      }),
    );
    expect(
      await db.deliveryAttempt.count({
        where: {
          tenantId,
          recipientId: learnerId,
          channel: 'email',
          category: 'enrollment_deadlines',
        },
      }),
    ).toBe(1);
  });

  it('a planned 1h reminder fires exactly once (INV-6)', async () => {
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const learnerId = await seedRecipient(tenantId);
    await db.enrollment.create({
      data: { id: randomUUID(), tenantId, courseId, learnerId, status: 'active' },
    });
    const due = new Date('2026-06-20T12:00:00.000Z');
    await db.assessment.create({
      data: { id: randomUUID(), tenantId, courseId, title: 'Quiz', dueAt: due, published: true },
    });

    const planNow = new Date('2026-06-20T10:30:00.000Z');
    expect((await planReminders(planNow, db)).planned).toBe(1); // only h1 (h24 already past)

    const fireNow = new Date('2026-06-20T11:05:00.000Z');
    expect((await fireDueReminders(fireNow, db)).fired).toBe(1);
    expect((await fireDueReminders(fireNow, db)).fired).toBe(0); // already fired

    const reminders = await db.notification.findMany({
      where: { tenantId, recipientId: learnerId, type: 'deadline.approaching' },
    });
    expect(reminders).toHaveLength(1);
  });

  it('a suppressed address blocks the send (INV-5)', async () => {
    const tenantId = randomUUID();
    const email = `bounce-${randomUUID()}@x.io`;
    const learnerId = await seedRecipient(tenantId, { email, contactConsent: true });
    await db.suppressionEntry.create({
      data: { id: randomUUID(), tenantId, channel: 'email', address: email, reason: 'hard_bounce' },
    });
    await subscriber(
      envelope({
        eventType: 'CertificateIssued',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, certificateId: randomUUID() },
      }),
    );
    await runSendTick(db);
    const attempt = await db.deliveryAttempt.findFirst({
      where: { tenantId, recipientId: learnerId, channel: 'email' },
    });
    expect(attempt?.status).toBe('suppressed');
    expect(attempt?.reason).toBe('suppressed_address');
  });

  it('TENANT-ISOLATION: a notification reaches only its recipient in its tenant (INV-8)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const learnerA = await seedRecipient(tenantA);
    await seedRecipient(tenantB);
    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId: tenantA,
        correlationId: randomUUID(),
        payload: { learnerId: learnerA, courseId: randomUUID() },
      }),
    );
    expect(await db.notification.count({ where: { tenantId: tenantB } })).toBe(0);
    expect(
      await db.notification.count({ where: { tenantId: tenantA, recipientId: learnerA } }),
    ).toBe(1);
  });
});
