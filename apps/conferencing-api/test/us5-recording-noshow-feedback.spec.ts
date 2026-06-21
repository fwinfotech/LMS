import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CertificateNotificationAdapter } from '../src/notifications/adapters/certificate-notification.adapter.js';
import { RecordingNotificationAdapter } from '../src/notifications/adapters/recording-notification.adapter.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { seedGuestParticipant, seedMeeting } from './notifications-helpers.js';

/**
 * T049 — US5 recording-started / no-show / feedback (AC1..AC5). Each is de-duplicated
 * and verdict-aware; a present participant gets a feedback request, an absent one a
 * no-show follow-up.
 */
describe('US5 recording / no-show / feedback (T049)', () => {
  let h: Harness;
  let org: TestOrg;
  let recordingAdapter: RecordingNotificationAdapter;
  let certAdapter: CertificateNotificationAdapter;

  beforeAll(async () => {
    h = await createHarness();
    recordingAdapter = h.app.get(RecordingNotificationAdapter);
    certAdapter = h.app.get(CertificateNotificationAdapter);
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.mailbox.clear();
    org = await createOrgWithOwner(h);
  });

  it('AC1/AC2: recording start → one alert per participant; re-fired → no dup', async () => {
    const m = await seedMeeting(h, org);
    const guestId = await seedGuestParticipant(h, org, m.meetingId, 'Patient');
    const intent = {
      organizationId: org.orgId,
      meetingId: m.meetingId,
      recordingId: 'rec-1',
      mediaSessionId: m.mediaSessionId,
      correlationId: 'cid-rec',
    };
    await recordingAdapter.recordingStarted(intent);
    await recordingAdapter.recordingStarted(intent); // re-fired start
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'RECORDING_STARTED' },
    });
    expect(rows).toHaveLength(1); // one participant (the guest), deduped
    expect(rows[0]!.recipientGuestId).toBe(guestId);
  });

  it('AC3/AC5: no-show → one follow-up; present → feedback request', async () => {
    const m = await seedMeeting(h, org);
    await certAdapter.sessionFollowUp({
      organizationId: org.orgId,
      sessionId: m.mediaSessionId,
      meetingId: m.meetingId,
      verdict: 'ABSENT',
      recipientAccountId: org.owner.accountId,
      correlationId: 'cid-noshow',
    });
    await certAdapter.sessionFollowUp({
      organizationId: org.orgId,
      sessionId: m.mediaSessionId,
      meetingId: m.meetingId,
      verdict: 'PRESENT',
      recipientAccountId: org.owner.accountId,
      correlationId: 'cid-fb',
    });
    const noShow = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, kind: 'NO_SHOW_FOLLOW_UP' },
    });
    const feedback = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, kind: 'FEEDBACK_REQUEST' },
    });
    expect(noShow).not.toBeNull();
    expect(feedback).not.toBeNull();
  });

  it('AC4: feedback request is deduped per (session, recipient)', async () => {
    const m = await seedMeeting(h, org);
    const intent = {
      organizationId: org.orgId,
      sessionId: m.mediaSessionId,
      meetingId: m.meetingId,
      verdict: 'PRESENT' as const,
      recipientAccountId: org.owner.accountId,
      correlationId: 'cid',
    };
    await certAdapter.sessionFollowUp(intent);
    await certAdapter.sessionFollowUp(intent);
    const rows = await h.prisma.notificationLog.findMany({
      where: { organizationId: org.orgId, kind: 'FEEDBACK_REQUEST' },
    });
    expect(rows).toHaveLength(1);
  });
});
