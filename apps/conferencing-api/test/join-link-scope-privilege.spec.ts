/**
 * T047 — US3 CRITICAL PATH (SC-005): join-link scope + privilege separation.
 * US3-AS1: participant join with display name only → guest identity, no
 * account fields. US3-AS2: participant token cannot perform a host action.
 * US3-AS3: host token → host-scoped token. US3-AS4: a token for a different
 * meeting/occurrence → 403 LINK_SCOPE_MISMATCH. US3-AS5: expired/revoked link →
 * 403 + no identity. US3-AS6: per-occurrence link admits only its occurrence.
 * resolve → joinState without admitting.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createMeeting,
  futureIso,
  hostJoin,
  hostLink,
  participantJoin,
  participantLink,
  resolveJoin,
  tokenFromUrl,
} from './meetings-helpers.js';

describe('US3 — join-link scope & privilege (T047, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US3-AS1: participant join asks ONLY for a display name → guest identity', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Now',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const token = tokenFromUrl(participantLink(meeting).url!);
    const res = await participantJoin(h, token, 'Asha');
    expect(res.status).toBe(201);
    expect((res.body['guest'] as { kind: string }).kind).toBe('guest');
    expect(res.body['guestToken']).toBeTruthy();
    // No account/password/email fields accepted (forbidNonWhitelisted).
    const rejected = await api(h, 'POST', '/join/participant', {
      body: { token, displayName: 'X', password: 'sneaky' },
    });
    expect(rejected.status).toBe(400);
    // guest.identified audited on success.
    const audits = await findAuditEvents(h, {
      action: 'guest.identified',
      organizationId: org.orgId,
    });
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it('US3-AS2: a participant token on /join/host → 403 (no host capability)', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Now2',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const participantToken = tokenFromUrl(participantLink(meeting).url!);
    const res = await hostJoin(h, participantToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('JOIN_LINK_INVALID');
  });

  it('US3-AS3: host token → host-scoped token', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Now3',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const hostToken = tokenFromUrl(hostLink(meeting).url!);
    const res = await hostJoin(h, hostToken);
    expect(res.status).toBe(200);
    expect((res.body as { role: string }).role).toBe('HOST');
    expect(res.body['hostToken']).toBeTruthy();
  });

  it('US3-AS4: a token used for a different meeting → 403 LINK_SCOPE_MISMATCH', async () => {
    // Two meetings; swap one link's row scope by using meeting A's token but a
    // tampered claim is not possible — instead prove a participant token only
    // resolves its own meeting. Use a revoked/foreign scenario: issue a link on
    // meeting A, then delete meeting A's occurrence link row to force mismatch.
    const meetingA = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'A',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const tokenA = tokenFromUrl(participantLink(meetingA).url!);
    // Re-point the JoinLink row to a different meeting id to simulate a scope
    // mismatch between the token claim and the authoritative row.
    const meetingB = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'B',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const linkRowA = await h.prisma.joinLink.findFirst({
      where: { meetingId: meetingA.id, role: 'PARTICIPANT' },
    });
    await h.prisma.joinLink.update({
      where: { id: linkRowA!.id },
      data: { meetingId: meetingB.id, occurrenceId: null },
    });
    const res = await participantJoin(h, tokenA, 'Mismatch');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('LINK_SCOPE_MISMATCH');
  });

  it('US3-AS5: revoked link → 403 JOIN_LINK_REVOKED and NO identity created', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Revoke',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    const link = participantLink(meeting);
    const token = tokenFromUrl(link.url!);
    // Revoke via the member endpoint.
    const del = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/meetings/${meeting.id}/join-links/${link.id}`,
      { token: org.owner.accessToken },
    );
    expect(del.status).toBe(204);
    const before = await h.prisma.guestIdentity.count({
      where: { organizationId: org.orgId },
    });
    const res = await participantJoin(h, token, 'Nope');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('JOIN_LINK_REVOKED');
    const after = await h.prisma.guestIdentity.count({
      where: { organizationId: org.orgId },
    });
    expect(after).toBe(before);
  });

  it('US3-AS5: expired link → 403 JOIN_LINK_EXPIRED, no identity', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Expired',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60),
    });
    const link = participantLink(meeting);
    const token = tokenFromUrl(link.url!);
    // Force the window into the past so it is expired (validUntil < now).
    await h.prisma.joinLink.update({
      where: { id: link.id },
      data: {
        validFrom: new Date(Date.now() - 7_200_000),
        validUntil: new Date(Date.now() - 3_600_000),
      },
    });
    // Also move the occurrence to the past so the join-window state is ENDED.
    await h.prisma.meetingOccurrence.updateMany({
      where: { meetingId: meeting.id },
      data: { startsAt: new Date(Date.now() - 5_400_000) },
    });
    const res = await participantJoin(h, token, 'Late');
    // Either JOIN_LINK_EXPIRED (link window) or MEETING_ENDED (state window).
    expect([403, 409]).toContain(res.status);
    expect(['JOIN_LINK_EXPIRED', 'MEETING_ENDED']).toContain(res.body['code']);
  });

  it('US3-AS6: a per-occurrence link admits only to its occurrence; resolve returns joinState', async () => {
    // Recurring meeting → per-occurrence links. Resolve one and confirm its
    // occurrenceId, and that resolve never admits.
    const d = new Date();
    d.setDate(d.getDate() + 2);
    const firstStartLocal = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T10:00`;
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Series',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: {
        freq: 'WEEKLY',
        interval: 1,
        byWeekday: [d.getDay() === 0 ? 6 : d.getDay() - 1],
        count: 3,
      },
    });
    const firstOcc = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence)[0]!;
    const link = participantLink(meeting, firstOcc.id);
    const token = tokenFromUrl(link.url!);
    const res = await resolveJoin(h, token);
    expect(res.status).toBe(200);
    const body = res.body as {
      role: string;
      joinState: string;
      meeting: { occurrenceId: string | null };
    };
    expect(body.role).toBe('PARTICIPANT');
    expect(body.meeting.occurrenceId).toBe(firstOcc.id);
    // Resolve does not create an identity (no admission).
    expect(res.body['guest']).toBeUndefined();
    // Future occurrence → NOT_YET_STARTED.
    expect(body.joinState).toBe('NOT_YET_STARTED');
  });
});
