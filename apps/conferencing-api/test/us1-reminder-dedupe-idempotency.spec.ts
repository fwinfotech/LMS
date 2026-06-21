import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EmailNotificationAdapter } from '../src/notifications/adapters/email-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedMeeting } from './notifications-helpers.js';

/**
 * T030 — US1 exactly-once (AC2, SC-001/SC-002). Re-firing the same intent (re-fired
 * tick / simulated restart / duplicate) produces NO second send — the deterministic
 * dedupeKey unique guard makes the duplicate a recorded no-op.
 */
describe('US1 reminder dedupe / exactly-once (T030)', () => {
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

  it('re-firing the same reminder intent never double-sends', async () => {
    const m = await seedMeeting(h, org);
    const intent = {
      organizationId: org.orgId,
      meetingId: m.meetingId,
      occurrenceId: m.occurrenceId,
      dueAt: new Date(),
      offsetMinutes: 1440,
      recipientScope: 'HOST' as const,
      channel: 'EMAIL' as const,
      stale: false,
      correlationId: 'cid-dup',
    };
    // Fire three times (re-fired tick / restart / duplicate event).
    await adapter.reminderDue(intent);
    await adapter.reminderDue(intent);
    await adapter.reminderDue(intent);

    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'MEETING_REMINDER' },
    });
    // Exactly one row — zero duplicates (SC-001/SC-002).
    expect(rows).toHaveLength(1);
  });

  it('different offsets are distinct sends (not de-duplicated)', async () => {
    const m = await seedMeeting(h, org);
    for (const offset of [1440, 60]) {
      await adapter.reminderDue({
        organizationId: org.orgId,
        meetingId: m.meetingId,
        occurrenceId: m.occurrenceId,
        dueAt: new Date(),
        offsetMinutes: offset,
        recipientScope: 'HOST',
        channel: 'EMAIL',
        stale: false,
        correlationId: 'cid',
      });
    }
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'MEETING_REMINDER' },
    });
    expect(rows).toHaveLength(2);
  });
});
