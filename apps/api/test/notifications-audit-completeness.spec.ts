import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { putLeadTimes, putTemplate, seedMeeting } from './notifications-helpers.js';
import { EmailNotificationAdapter } from '../src/notifications/adapters/email-notification.adapter.js';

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
    await putTemplate(h, org.orgId, org.owner.accessToken, 'MEETING_REMINDER', 'STARTING_SOON', 'en', {
      subject: 'Hi {{meetingTitle}}',
      body: 'ok',
    });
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
