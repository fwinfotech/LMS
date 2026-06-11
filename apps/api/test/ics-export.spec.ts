/**
 * T068 — US6 (SC-010, FR-032/FR-033): .ics export. US6-AS1: scheduled meeting →
 * text/calendar with one VEVENT (title, UTC DTSTART/DTEND, join URL, role
 * honored). US6-AS2: recurring series → RRULE + EXDATE for skipped + override
 * VEVENTs with RECURRENCE-ID + VTIMEZONE-ish marker. US6-AS3: cancelled →
 * STATUS:CANCELLED, never an active event. 404 for unknown.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting, futureIso } from './meetings-helpers.js';

async function fetchIcs(
  h: Harness,
  org: TestOrg,
  path: string,
): Promise<{ status: number; contentType: string | null; body: string }> {
  const res = await fetch(`${h.baseUrl}${path}`, {
    headers: { authorization: `Bearer ${org.owner.accessToken}` },
  });
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    body: await res.text(),
  };
}

describe('US6 — .ics export (T068)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US6-AS1: scheduled meeting → text/calendar with one VEVENT + join URL', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'ICS scheduled',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
    });
    const res = await fetchIcs(
      h,
      org,
      `/orgs/${org.orgId}/meetings/${meeting.id}/calendar.ics?role=PARTICIPANT`,
    );
    expect(res.status).toBe(200);
    expect(res.contentType).toContain('text/calendar');
    expect(res.body).toContain('BEGIN:VCALENDAR');
    expect(res.body).toContain('BEGIN:VEVENT');
    expect(res.body).toContain('SUMMARY:ICS scheduled');
    expect(res.body).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(res.body).toMatch(/DTEND:\d{8}T\d{6}Z/);
    expect(res.body).toContain('URL:');
    expect(res.body).toContain('role=PARTICIPANT');
    expect(res.body).toContain('END:VCALENDAR');
  });

  it('US6-AS2: recurring series → RRULE + EXDATE for skipped + override RECURRENCE-ID', async () => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    const firstStartLocal = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}T10:00`;
    const weekday = d.getDay() === 0 ? 6 : d.getDay() - 1;
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'ICS series',
      durationMinutes: 30,
      timezone: 'America/New_York',
      firstStartLocal,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [weekday], count: 5 },
    });
    const sorted = [...meeting.occurrences].sort((a, b) => a.sequence - b.sequence);
    // Skip occurrence #2, override occurrence #3.
    await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${sorted[2]!.id}/skip`,
      { token: org.owner.accessToken },
    );
    await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${sorted[3]!.id}`,
      {
        token: org.owner.accessToken,
        body: {
          startsAt: new Date(
            new Date(sorted[3]!.startsAt).getTime() + 86_400_000,
          ).toISOString(),
        },
      },
    );
    const res = await fetchIcs(
      h,
      org,
      `/orgs/${org.orgId}/meetings/${meeting.id}/calendar.ics`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('RRULE:');
    expect(res.body).toContain('FREQ=WEEKLY');
    expect(res.body).toContain('EXDATE:');
    expect(res.body).toContain('RECURRENCE-ID:');
  });

  it('US6-AS3: cancelled meeting → STATUS:CANCELLED, never an active event', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'ICS cancelled',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings/${meeting.id}/cancel`, {
      token: org.owner.accessToken,
    });
    const res = await fetchIcs(
      h,
      org,
      `/orgs/${org.orgId}/meetings/${meeting.id}/calendar.ics`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('STATUS:CANCELLED');
    expect(res.body).not.toContain('STATUS:CONFIRMED');
  });

  it('single-occurrence .ics → one VEVENT', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'ICS single occ',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(60 * 24),
    });
    const occId = meeting.occurrences[0]!.id;
    const res = await fetchIcs(
      h,
      org,
      `/orgs/${org.orgId}/meetings/${meeting.id}/occurrences/${occId}/calendar.ics`,
    );
    expect(res.status).toBe(200);
    const veventCount = (res.body.match(/BEGIN:VEVENT/g) ?? []).length;
    expect(veventCount).toBe(1);
  });

  it('404 for an unknown meeting id', async () => {
    const res = await fetchIcs(
      h,
      org,
      `/orgs/${org.orgId}/meetings/00000000-0000-4000-8000-000000000000/calendar.ics`,
    );
    expect(res.status).toBe(404);
  });
});
