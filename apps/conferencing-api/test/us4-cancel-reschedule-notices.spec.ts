import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EmailNotificationAdapter } from '../src/notifications/adapters/email-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedMeeting } from './notifications-helpers.js';

/**
 * T043 — US4 cancel/reschedule notices (AC1/AC2/AC3/AC4). The notice delivery is
 * dedupe-keyed (cancel twice → one notice); the reschedule notice carries the new
 * time. (The schedule invalidation itself is 002's — proven in its own suites.)
 */
describe('US4 cancel/reschedule notices (T043)', () => {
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

  it('AC1/AC2: cancel delivers one notice; cancel twice → no second notice', async () => {
    const m = await seedMeeting(h, org);
    const intent = {
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      startsAt: new Date(),
      correlationId: 'cid-cancel',
    };
    await adapter.meetingCancelled(intent);
    await adapter.meetingCancelled(intent); // idempotent
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'MEETING_CANCELLED' },
    });
    expect(rows).toHaveLength(1);
  });

  it('AC3: reschedule delivers a notice with the new time', async () => {
    const m = await seedMeeting(h, org);
    const newStart = new Date(Date.now() + 172_800_000);
    await adapter.meetingRescheduled({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      oldStartsAt: new Date(),
      newStartsAt: newStart,
      correlationId: 'cid-resched',
    });
    const row = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, kind: 'MEETING_RESCHEDULED' },
    });
    expect(row).not.toBeNull();
    expect(row!.renderedBody).toContain(newStart.toISOString());
  });

  it('notices are notable → audited (notification.sent)', async () => {
    const m = await seedMeeting(h, org);
    await adapter.meetingCancelled({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      startsAt: new Date(),
      correlationId: 'cid',
    });
    const audit = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'notification.sent' },
    });
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });
});
