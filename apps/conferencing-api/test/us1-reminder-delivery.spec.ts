import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EmailNotificationAdapter } from '../src/notifications/adapters/email-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { notificationMessages, putTemplate, seedMeeting } from './notifications-helpers.js';

/**
 * T029 — US1 reminder delivery (AC1/AC3/AC4/AC5/AC6). Drives 002's reminderDue intent
 * through the bound EmailNotificationAdapter for a host recipient + asserts one
 * localized delivery-log row + NO-LIVE-SEND (dev mailbox metadata, nothing transmitted).
 */
describe('US1 reminder delivery (T029)', () => {
  let h: Harness;
  let org: TestOrg;
  let adapter: EmailNotificationAdapter;

  beforeAll(async () => {
    h = await createHarness();
    adapter = h.app.get(EmailNotificationAdapter);
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.mailbox.clear();
    org = await createOrgWithOwner(h);
  });

  it('AC4/AC6: an unconfigured org → built-in default, recorded + NO-LIVE-SEND', async () => {
    const m = await seedMeeting(h, org);
    await adapter.reminderDue({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      dueAt: new Date(Date.now() + 86_400_000),
      offsetMinutes: 1440,
      recipientScope: 'HOST',
      channel: 'EMAIL',
      stale: false,
      correlationId: 'cid-1',
    });

    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'MEETING_REMINDER' },
    });
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.channel).toBe('EMAIL');
    expect(row.status).toBe('RENDERED');
    expect(row.state).toBe('STARTING_SOON'); // 1440 > JOIN_NOW threshold
    expect(row.dedupeKey.length).toBeGreaterThan(0);
    // Recipient PII is minimized — never the raw email.
    expect(row.recipientRef).not.toContain('@');
    // NO-LIVE-SEND: dev mailbox captured exactly one rendered notification.
    expect(notificationMessages(h)).toHaveLength(1);
  });

  it('AC1: a hi-locale org template renders the reminder in Hindi', async () => {
    const m = await seedMeeting(h, org);
    await putTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'hi',
      {
        subject: 'हिंदी अनुस्मारक {{meetingTitle}}',
        body: 'नमस्ते {{participantName}}',
      },
    );
    // Force the recipient locale to hi via a direct delivery (the safe-default port is en;
    // here we prove the hi org template is selected when the recipient locale is hi).
    const { NotificationDeliveryService } =
      await import('../src/notifications/notification-delivery.service.js');
    const delivery = h.app.get(NotificationDeliveryService);
    await delivery.deliver({
      organizationId: org.orgId,
      kind: 'MEETING_REMINDER',
      sourceRef: `occurrence:${m.occurrenceId}`,
      recipients: [{ email: 'hi@example.test', displayName: 'हिंदी', locale: 'hi' }],
      offsetMinutes: 1440,
      placeholders: { meetingTitle: 'सत्र', participantName: 'हिंदी' },
      correlationId: 'cid-hi',
    });
    const row = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, locale: 'hi' },
    });
    expect(row).not.toBeNull();
    expect(row!.renderedSubject).toContain('हिंदी अनुस्मारक');
  });

  it('AC3: two lead times → earlier STARTING_SOON + near-start JOIN_NOW', async () => {
    const m = await seedMeeting(h, org);
    for (const offset of [1440, 10]) {
      await adapter.reminderDue({
        organizationId: org.orgId,
        meetingId: m.meetingId,
        occurrenceId: m.occurrenceId,
        dueAt: new Date(),
        offsetMinutes: offset,
        recipientScope: 'HOST',
        channel: 'EMAIL',
        stale: false,
        correlationId: `cid-${offset}`,
      });
    }
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'MEETING_REMINDER' },
      orderBy: { state: 'asc' },
    });
    expect(rows).toHaveLength(2);
    const states = rows.map((r) => r.state).sort();
    expect(states).toEqual(['JOIN_NOW', 'STARTING_SOON']);
  });
});
