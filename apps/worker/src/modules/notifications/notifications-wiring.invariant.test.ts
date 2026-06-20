import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { EventEnvelope } from '@repo/jobs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { handleNotificationEvent } from './notification-outbox-subscriber';
import { fireDueReminders, planReminders } from './reminder-tick';
import { runSendTick } from './send-tick';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 033 — Article-II safety invariants for the notification pathway (test:invariants:gate). Each invariant
 * asserts a property the system must NEVER violate:
 *   NOTIFY-EXACTLY-ONCE, REQUIRED-CATEGORY-ALWAYS-DELIVERED,
 *   NO-DELIVERY-TO-SUPPRESSED-OR-UNCONSENTED, REMINDER-FIRES-ONCE, TENANT-ISOLATION.
 */
describe.skipIf(!hasTestDb)('033 notifications-wiring safety invariants (Art. II/VII/XIV)', () => {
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

  const seed = async (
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
      data: { id: randomUUID(), tenantId, accountId: id, displayName: 'T' },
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

  it('NOTIFY-EXACTLY-ONCE: event redelivery/retry never duplicates a notification or an attempt (INV-1)', async () => {
    const tenantId = randomUUID();
    const learnerId = await seed(tenantId, { contactConsent: true });
    const env = envelope({
      eventType: 'LearnerEnrolled',
      tenantId,
      correlationId: randomUUID(),
      payload: { learnerId, courseId: randomUUID() },
    });
    await subscriber(env);
    await subscriber(env);
    await subscriber(env);
    expect(await db.notification.count({ where: { tenantId, recipientId: learnerId } })).toBe(1);
    // at most one attempt per channel per event (the dedup anchor).
    expect(
      await db.deliveryAttempt.count({
        where: { tenantId, recipientId: learnerId, channel: 'email' },
      }),
    ).toBe(1);
    expect(
      await db.deliveryAttempt.count({
        where: { tenantId, recipientId: learnerId, channel: 'in_app' },
      }),
    ).toBe(1);
  });

  it('REQUIRED-CATEGORY-ALWAYS-DELIVERED: a required category is delivered in-app even with every switch off (INV-3)', async () => {
    const tenantId = randomUUID();
    const learnerId = await seed(tenantId);
    // turn every master switch off; a required category must still reach the in-app center.
    await db.userProfile.updateMany({
      where: { tenantId, accountId: learnerId },
      data: { notifyInApp: false, notifyEmail: false, notifyPush: false },
    });
    await subscriber(
      envelope({
        eventType: 'CertificateIssued',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId, certificateId: randomUUID() },
      }),
    );
    expect(
      await db.notification.count({
        where: { tenantId, recipientId: learnerId, type: 'certificate.issued' },
      }),
    ).toBe(1);
  });

  it('NO-DELIVERY-TO-SUPPRESSED-OR-UNCONSENTED: no contact send happens without consent or to a suppressed address (INV-4/INV-5)', async () => {
    const tenantId = randomUUID();
    // (a) no consent → suppressed(no_consent), no providerMessageId set.
    const noConsent = await seed(tenantId, { contactConsent: false });
    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId: noConsent, courseId: randomUUID() },
      }),
    );
    // (b) consented but suppressed address → suppressed(suppressed_address).
    const email = `b-${randomUUID()}@x.io`;
    const suppressed = await seed(tenantId, { email, contactConsent: true });
    await db.suppressionEntry.create({
      data: { id: randomUUID(), tenantId, channel: 'email', address: email, reason: 'complaint' },
    });
    await subscriber(
      envelope({
        eventType: 'LearnerEnrolled',
        tenantId,
        correlationId: randomUUID(),
        payload: { learnerId: suppressed, courseId: randomUUID() },
      }),
    );
    await runSendTick(db);

    const a = await db.deliveryAttempt.findFirst({
      where: { tenantId, recipientId: noConsent, channel: 'email' },
    });
    expect(a?.status).toBe('suppressed');
    expect(a?.providerMessageId).toBeNull(); // nothing left the system

    const b = await db.deliveryAttempt.findFirst({
      where: { tenantId, recipientId: suppressed, channel: 'email' },
    });
    expect(b?.status).toBe('suppressed');
    expect(b?.reason).toBe('suppressed_address');
    expect(b?.providerMessageId).toBeNull();

    // No attempt anywhere reached 'sent' for these two recipients.
    expect(
      await db.deliveryAttempt.count({
        where: { tenantId, recipientId: { in: [noConsent, suppressed] }, status: 'sent' },
      }),
    ).toBe(0);
  });

  it('REMINDER-FIRES-ONCE: re-running the firing tick never double-notifies a deadline (INV-6)', async () => {
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const learnerId = await seed(tenantId);
    await db.enrollment.create({
      data: { id: randomUUID(), tenantId, courseId, learnerId, status: 'active' },
    });
    const due = new Date('2026-06-20T12:00:00.000Z');
    await db.assessment.create({
      data: { id: randomUUID(), tenantId, courseId, title: 'Q', dueAt: due, published: true },
    });
    const planNow = new Date('2026-06-20T10:30:00.000Z');
    await planReminders(planNow, db);
    // re-planning is idempotent (the unique key); still only the future h1 row.
    await planReminders(planNow, db);
    expect(await db.reminderSchedule.count({ where: { tenantId } })).toBe(1);

    const fireNow = new Date('2026-06-20T11:05:00.000Z');
    await fireDueReminders(fireNow, db);
    await fireDueReminders(fireNow, db); // re-fire
    expect(
      await db.notification.count({
        where: { tenantId, recipientId: learnerId, type: 'deadline.approaching' },
      }),
    ).toBe(1);
  });

  it('TENANT-ISOLATION: an event in one tenant never delivers into another tenant/recipient (INV-8)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const learnerA = await seed(tenantA, { contactConsent: true });
    const learnerB = await seed(tenantB, { contactConsent: true });
    await subscriber(
      envelope({
        eventType: 'CertificateIssued',
        tenantId: tenantA,
        correlationId: randomUUID(),
        payload: { learnerId: learnerA, certificateId: randomUUID() },
      }),
    );
    await runSendTick(db);
    // tenant B sees nothing.
    expect(await db.notification.count({ where: { tenantId: tenantB } })).toBe(0);
    expect(await db.deliveryAttempt.count({ where: { tenantId: tenantB } })).toBe(0);
    expect(await db.notification.count({ where: { recipientId: learnerB } })).toBe(0);
    // tenant A's learner got exactly their notification.
    expect(
      await db.notification.count({ where: { tenantId: tenantA, recipientId: learnerA } }),
    ).toBe(1);
  });
});
