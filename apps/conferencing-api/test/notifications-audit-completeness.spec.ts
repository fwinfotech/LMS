import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EmailNotificationAdapter } from '../src/notifications/adapters/email-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { clearOutbox, optOutContact, putChannelPolicy, putContact } from './messaging-helpers.js';
import { putLeadTimes, putTemplate, seedMeeting } from './notifications-helpers.js';

/**
 * T063 — audit completeness (SC-007): notable sends/template/lead-time writes emit the
 * correct notification.* event; ordinary per-reminder sends are delivery-log evidence
 * (NOT audit); audit bodies carry no recipient address/body. T080 — the NOTIFICATION_LOG
 * retention class is registered (a no-premature-deletion safe default).
 */
describe('notifications audit completeness (T063/T080)', () => {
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
    org = await createOrgWithOwner(h);
  });

  it('template/lead-time writes emit notification.template_updated / lead_time_updated', async () => {
    await putTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      {
        subject: 'Hi {{meetingTitle}}',
        body: 'ok',
      },
    );
    await putLeadTimes(h, org.orgId, org.owner.accessToken, [1440, 10]);
    const tmpl = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'notification.template_updated' },
    });
    const lead = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'notification.lead_time_updated' },
    });
    expect(tmpl.length).toBe(1);
    expect(lead.length).toBe(1);
    // Audit body carries no recipient address / rendered body.
    expect(JSON.stringify(tmpl[0])).not.toContain('@');
  });

  it('ordinary reminder sends are delivery-log evidence, NOT audit', async () => {
    const m = await seedMeeting(h, org);
    await adapter.reminderDue({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      dueAt: new Date(),
      offsetMinutes: 1440,
      recipientScope: 'HOST',
      channel: 'EMAIL',
      stale: false,
      correlationId: 'cid',
    });
    // The send is in the log...
    expect(
      await h.prisma.notificationLog.count({
        where: { organizationId: org.orgId, kind: 'MEETING_REMINDER' },
      }),
    ).toBe(1);
    // ...but NOT in the audit chain (no notification.sent for an ordinary reminder).
    expect(
      await h.prisma.auditEvent.count({
        where: { organizationId: org.orgId, action: 'notification.sent' },
      }),
    ).toBe(0);
  });

  it('feature 025: contact opt-in/out emit the two new actions; channel-stamped sends carry the channel', async () => {
    clearOutbox(h);
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876590001',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_RESCHEDULED: ['EMAIL', 'SMS'],
    });

    expect(
      await h.prisma.auditEvent.count({
        where: { organizationId: org.orgId, action: 'notification.contact_opted_in' },
      }),
    ).toBe(1);

    await optOutContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
    });
    expect(
      await h.prisma.auditEvent.count({
        where: { organizationId: org.orgId, action: 'notification.contact_opted_out' },
      }),
    ).toBe(1);

    // A notable multichannel send stamps the channel in the notification.sent payload. Re-opt-in
    // first so the SMS leg delivers (it was just opted out).
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876590001',
      optInSms: true,
      optInWhatsapp: false,
    });
    const delivery = h.app.get(
      (await import('../src/notifications/notification-delivery.service.js'))
        .NotificationDeliveryService,
    );
    await delivery.deliver({
      organizationId: org.orgId,
      kind: 'MEETING_RESCHEDULED',
      sourceRef: 'occurrence:occ-resched:1',
      recipients: [
        { email: `${org.owner.accountId}@recipients.test`, accountId: org.owner.accountId },
      ],
      placeholders: { meetingTitle: 'x' },
      correlationId: 'cid-resched',
      auditNotable: true,
    });
    const sent = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'notification.sent' },
    });
    const channels = sent.map((e) => (e.newValue as { channel?: string } | null)?.channel);
    expect(channels).toContain('EMAIL');
    expect(channels).toContain('SMS');
  });

  it('T080: NOTIFICATION_LOG is a registered retention class with a safe default', async () => {
    const { api } = await import('./helpers.js');
    const res = await api(h, 'GET', `/orgs/${org.orgId}/admin/retention`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const items = res.body['items'] as Array<Record<string, unknown>>;
    const notif = items.find((i) => i['dataClass'] === 'NOTIFICATION_LOG');
    expect(notif).toBeDefined();
    expect(notif?.['mode']).toBe('DAYS');
    expect(Number(notif?.['retentionDays'])).toBeGreaterThan(0);
  });
});
