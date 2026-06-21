import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LobbyNotificationAdapter } from '../src/notifications/adapters/lobby-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedMeeting } from './notifications-helpers.js';

/**
 * T033 — US2 someone-waiting host alert (AC1/AC2/AC3/AC4). Drives 003's
 * someoneWaiting signal through the bound LobbyNotificationAdapter: the host gets one
 * alert; a second arrival within the coalescing window is de-duplicated; cross-tenant
 * isolation holds; the correlation id is recorded.
 */
describe('US2 someone-waiting alert (T033)', () => {
  let h: Harness;
  let org: TestOrg;
  let adapter: LobbyNotificationAdapter;

  beforeAll(async () => {
    h = await createHarness();
    adapter = h.app.get(LobbyNotificationAdapter);
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.mailbox.clear();
    org = await createOrgWithOwner(h);
  });

  it('AC1/AC4: the host gets one alert, recorded with the correlation id', async () => {
    const m = await seedMeeting(h, org);
    const arrivedAt = new Date();
    await adapter.someoneWaiting({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      arrivalId: 'arr-1',
      claimedDisplayName: 'Guest',
      arrivedAt,
      correlationId: 'cid-wait',
    });
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'SOMEONE_WAITING' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.correlationId).toBe('cid-wait');
    expect(rows[0]!.recipientAccountId).toBe(org.owner.accountId);
  });

  it('AC2: a second arrival within the coalescing window → no second alert', async () => {
    const m = await seedMeeting(h, org);
    // Anchor to a bucket START (floor to the 120s window) so both arrivals are
    // DETERMINISTICALLY in the same coalescing bucket regardless of wall-clock phase —
    // otherwise t0 + 30s could straddle a bucket boundary and (correctly) not coalesce.
    const windowSec = 120;
    const bucketStartMs = Math.floor(Date.now() / 1000 / windowSec) * windowSec * 1000;
    const t0 = new Date(bucketStartMs);
    await adapter.someoneWaiting({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      arrivalId: 'arr-1',
      claimedDisplayName: 'Guest 1',
      arrivedAt: t0,
      correlationId: 'cid-1',
    });
    await adapter.someoneWaiting({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      arrivalId: 'arr-2',
      claimedDisplayName: 'Guest 2',
      arrivedAt: new Date(bucketStartMs + 30_000), // +30s, guaranteed same bucket
      correlationId: 'cid-2',
    });
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'SOMEONE_WAITING' },
    });
    expect(rows).toHaveLength(1); // coalesced
  });

  it('AC3: cross-tenant isolation — org-B host never alerted for org-A meeting', async () => {
    const m = await seedMeeting(h, org);
    await adapter.someoneWaiting({
      organizationId: org.orgId,
      meetingId: m.meetingId,
      arrivalId: 'arr-1',
      claimedDisplayName: 'Guest',
      arrivedAt: new Date(),
      correlationId: 'cid',
    });
    const orgB = await createOrgWithOwner(h);
    const bRows = await h.prisma.notificationLog.findMany({
      where: { organizationId: orgB.orgId },
    });
    expect(bRows).toHaveLength(0);
  });
});
