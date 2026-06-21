/**
 * T056 — US4 CRITICAL PATH (SC-006): cancellation invalidates links + audited.
 * US4-AS1: cancel → CANCELLED, all links invalidated immediately, future
 * occurrences cancelled, pending reminders cancelled, past retained,
 * meeting.cancelled + joinlink.revoked×N + reminder cancellations audited.
 * US4-AS2: a previously valid link after cancel → refused, not admitted.
 * US4-AS5: editing/rescheduling a cancelled/ended meeting → 409 no change.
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
  participantJoin,
  participantLink,
  tokenFromUrl,
} from './meetings-helpers.js';

describe('US4 — cancellation invalidates links (T056, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US4-AS1: cancel → CANCELLED, all links revoked, reminders cancelled, audited', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Cancel me',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
    });
    const cancel = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`,
      { token: org.owner.accessToken },
    );
    expect(cancel.status).toBe(200);
    expect((cancel.body['meeting'] as { status: string }).status).toBe(
      'CANCELLED',
    );

    // All links revoked.
    const links = await h.prisma.joinLink.findMany({
      where: { meetingId: meeting.id },
    });
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.revokedAt !== null)).toBe(true);

    // Pending reminders cancelled.
    const reminders = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id },
    });
    expect(reminders.every((r) => r.state !== 'PENDING')).toBe(true);

    // Audits.
    expect(
      (await findAuditEvents(h, { action: 'meeting.cancelled', targetId: meeting.id })).length,
    ).toBe(1);
    expect(
      (await findAuditEvents(h, { action: 'joinlink.revoked', organizationId: org.orgId })).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('US4-AS2: a previously valid link after cancel → refused, not admitted', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Stale link',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(30),
    });
    const token = tokenFromUrl(participantLink(meeting).url!);
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    const before = await h.prisma.guestIdentity.count({
      where: { organizationId: org.orgId },
    });
    const res = await participantJoin(h, token, 'Stale');
    expect([403, 409]).toContain(res.status);
    expect(['JOIN_LINK_REVOKED', 'MEETING_CANCELLED']).toContain(
      res.body['code'],
    );
    const after = await h.prisma.guestIdentity.count({
      where: { organizationId: org.orgId },
    });
    expect(after).toBe(before);
  });

  it('US4-AS5: cancel a cancelled meeting → 409 INVALID_MEETING_STATE (no change)', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Double cancel',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(30),
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    const again = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`,
      { token: org.owner.accessToken },
    );
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('INVALID_MEETING_STATE');
  });

  it('US4-AS5: editing a cancelled meeting → 409 INVALID_MEETING_STATE', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Edit cancelled',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(30),
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    const edit = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}`,
      { token: org.owner.accessToken, body: { title: 'New title' } },
    );
    expect(edit.status).toBe(409);
    expect(edit.body['code']).toBe('INVALID_MEETING_STATE');
  });

  it('cancel retains past occurrences for a recurring series, cancels future', async () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const firstStartLocal = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T10:00`;
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Series cancel',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [d.getDay() === 0 ? 6 : d.getDay() - 1], count: 4 },
    });
    // Mark the first occurrence as ENDED (a past, historical record).
    const first = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence)[0]!;
    await h.prisma.meetingOccurrence.update({
      where: { id: first.id },
      data: { status: 'ENDED', endedAt: new Date() },
    });
    const cancel = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/series/cancel`,
      { token: org.owner.accessToken },
    );
    expect(cancel.status).toBe(200);
    const occ = await h.prisma.meetingOccurrence.findMany({
      where: { meetingId: meeting.id },
    });
    const ended = occ.find((o) => o.id === first.id);
    expect(ended?.status).toBe('ENDED'); // past retained
    const others = occ.filter((o) => o.id !== first.id);
    expect(others.every((o) => o.status === 'CANCELLED')).toBe(true);
  });
});
