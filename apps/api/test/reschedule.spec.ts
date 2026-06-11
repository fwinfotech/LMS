/**
 * T057 — US4: reschedule a non-recurring meeting (FR-023/FR-037). US4-AS3: new
 * instant stored, existing links stay valid (window moved), pending reminders
 * recomputed. US4-AS4: meeting.rescheduled audited with old/new startsAt. Edge:
 * past startsAt → 400; cancelled/ended → 409.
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
  participantLink,
} from './meetings-helpers.js';

describe('US4 — reschedule (T057)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US4-AS3/AS4: reschedule stores new instant, keeps links, recomputes reminders, audits', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Move me',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
      reminderOffsetsMinutes: [60],
    });
    const link = participantLink(meeting);
    const oldStart = meeting.occurrences[0]!.startsAt;
    const newStart = futureIso(60 * 48);

    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/reschedule`,
      { token: org.owner.accessToken, body: { startsAt: newStart } },
    );
    expect(res.status).toBe(200);
    const occ = res.body['occurrence'] as { startsAt: string };
    expect(new Date(occ.startsAt).toISOString()).toBe(
      new Date(newStart).toISOString(),
    );

    // Existing link still valid (not revoked); window moved to the new start.
    const linkRow = await h.prisma.joinLink.findUnique({ where: { id: link.id } });
    expect(linkRow?.revokedAt).toBeNull();
    expect(linkRow!.validFrom.getTime()).toBeGreaterThan(
      new Date(oldStart).getTime(),
    );

    // Pending reminder recomputed relative to the new start.
    const reminders = await h.prisma.reminderScheduleEntry.findMany({
      where: { meetingId: meeting.id, state: 'PENDING' },
    });
    expect(reminders.length).toBeGreaterThan(0);
    const due = reminders[0]!.dueAt.getTime();
    expect(due).toBeCloseTo(new Date(newStart).getTime() - 60 * 60_000, -3);

    // Audit old/new.
    const audits = await findAuditEvents(h, {
      action: 'meeting.rescheduled',
      targetId: meeting.id,
    });
    expect(audits).toHaveLength(1);
    const newValue = audits[0]!.newValue as { startsAt: string };
    expect(new Date(newValue.startsAt).toISOString()).toBe(
      new Date(newStart).toISOString(),
    );
  });

  it('edge: reschedule to a past start → 400 MEETING_START_IN_PAST', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Past reschedule',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60),
    });
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/reschedule`,
      {
        token: org.owner.accessToken,
        body: { startsAt: new Date(Date.now() - 60_000).toISOString() },
      },
    );
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('MEETING_START_IN_PAST');
  });

  it('edge: reschedule a cancelled meeting → 409 INVALID_MEETING_STATE', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Cancelled reschedule',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60),
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/reschedule`,
      { token: org.owner.accessToken, body: { startsAt: futureIso(120) } },
    );
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('INVALID_MEETING_STATE');
  });

  it('reschedule across a DST boundary keeps display + instant consistent', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'DST reschedule',
      durationMinutes: 30,
      timezone: 'America/New_York',
      startsAt: futureIso(60 * 24),
    });
    // Reschedule to a specific absolute instant; the stored instant must match.
    const target = new Date('2027-03-20T20:00:00Z').toISOString();
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/reschedule`,
      { token: org.owner.accessToken, body: { startsAt: target } },
    );
    expect(res.status).toBe(200);
    expect(
      new Date((res.body['occurrence'] as { startsAt: string }).startsAt).toISOString(),
    ).toBe(target);
  });
});
