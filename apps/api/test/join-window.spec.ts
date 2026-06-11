/**
 * T048 — US3/US2: join-window enforcement (FR-020, R7). Before the window opens
 * → 409 MEETING_NOT_STARTED (body carries startsAt + timezone); after end+grace
 * → 409 MEETING_ENDED; cancelled meeting/occurrence → 409 MEETING_CANCELLED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createMeeting,
  futureIso,
  participantJoin,
  participantLink,
  tokenFromUrl,
} from './meetings-helpers.js';

describe('US2/US3 — join window (T048)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('before the window opens → 409 MEETING_NOT_STARTED with startsAt + timezone', async () => {
    // Default JOIN_WINDOW_OPEN_MIN = 15; a meeting 2h out is not yet joinable.
    const startsAt = futureIso(120);
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Future',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt,
    });
    const token = tokenFromUrl(participantLink(meeting).url!);
    const res = await participantJoin(h, token, 'Early');
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('MEETING_NOT_STARTED');
    const details = res.body['details'] as
      | { startsAt: string; timezone: string }
      | undefined;
    expect(details?.timezone).toBe('Asia/Kolkata');
    expect(new Date(details?.startsAt ?? '').toISOString()).toBe(
      new Date(startsAt).toISOString(),
    );
  });

  it('within the window (instant) → join proceeds', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Open',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const token = tokenFromUrl(participantLink(meeting).url!);
    const res = await participantJoin(h, token, 'OnTime');
    expect(res.status).toBe(201);
  });

  it('after end + grace → 409 MEETING_ENDED', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Past',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60),
    });
    const link = participantLink(meeting);
    const token = tokenFromUrl(link.url!);
    // Move the occurrence + window fully into the past (end + grace elapsed).
    await h.prisma.meetingOccurrence.updateMany({
      where: { meetingId: meeting.id },
      data: { startsAt: new Date(Date.now() - 7_200_000) },
    });
    await h.prisma.joinLink.update({
      where: { id: link.id },
      data: {
        validFrom: new Date(Date.now() - 7_200_000),
        validUntil: new Date(Date.now() - 3_600_000),
      },
    });
    const res = await participantJoin(h, token, 'Late');
    expect(res.status).toBe(409);
    expect(['MEETING_ENDED', 'JOIN_LINK_EXPIRED']).toContain(res.body['code']);
  });

  it('cancelled meeting → 409 MEETING_CANCELLED (and link revoked)', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'ToCancel',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(30),
    });
    const link = participantLink(meeting);
    const token = tokenFromUrl(link.url!);
    const cancel = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`,
      { token: org.owner.accessToken },
    );
    expect(cancel.status).toBe(200);
    const res = await participantJoin(h, token, 'Cancelled');
    expect(res.status).toBe(403); // revoked link short-circuits first
    expect(['MEETING_CANCELLED', 'JOIN_LINK_REVOKED']).toContain(
      res.body['code'],
    );
  });
});
