/**
 * T021 — US2: instant + scheduled meeting creation (FR-001/FR-002/FR-004/
 * FR-007). INSTANT → STARTED + host/participant links + audited;
 * SCHEDULED → one occurrence storing absolute UTC + IANA tz; response instants
 * are UTC + the meeting timezone present; edge cases 400 INVALID_DURATION /
 * MEETING_START_IN_PAST / INVALID_TIMEZONE.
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
  hostLink,
  participantLink,
} from './meetings-helpers.js';

describe('US2 — instant & scheduled meetings (T021)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS1: INSTANT → 201 STARTED with host + participant links + audited', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Quick consult',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    expect(meeting.status).toBe('STARTED');
    expect(meeting.occurrences).toHaveLength(1);
    expect(meeting.occurrences[0]?.status).toBe('STARTED');
    // host + participant links issued at once.
    expect(hostLink(meeting).url).toBeTruthy();
    expect(participantLink(meeting).url).toBeTruthy();

    const created = await findAuditEvents(h, {
      action: 'meeting.created',
      targetId: meeting.id,
    });
    expect(created).toHaveLength(1);
    const started = await findAuditEvents(h, {
      action: 'meeting.started',
      targetId: meeting.id,
    });
    expect(started).toHaveLength(1);
    const issued = await findAuditEvents(h, {
      action: 'joinlink.issued',
      organizationId: org.orgId,
    });
    expect(issued.length).toBeGreaterThanOrEqual(2);
  });

  it('returns conflicts:[] when there is no host overlap', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Solo',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: futureIso(60 * 24 * 30),
      },
    });
    expect(res.status).toBe(201);
    expect(res.body['conflicts']).toEqual([]);
  });

  it('US2-AS2: SCHEDULED → 201 SCHEDULED with one occurrence storing UTC + tz', async () => {
    const startsAt = futureIso(60 * 24); // tomorrow
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Intake',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      startsAt,
    });
    expect(meeting.status).toBe('SCHEDULED');
    expect(meeting.occurrences).toHaveLength(1);
    const occ = meeting.occurrences[0];
    // Absolute UTC instant stored, parseable, equal to the requested instant.
    expect(new Date(occ?.startsAt ?? '').toISOString()).toBe(
      new Date(startsAt).toISOString(),
    );
  });

  it('US2-AS5: response instants are UTC and the meeting timezone is present', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Tz check',
        durationMinutes: 30,
        timezone: 'America/New_York',
        startsAt: futureIso(60 * 48),
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as { timezone: string; createdAt: string };
    expect(meeting.timezone).toBe('America/New_York');
    // UTC ISO (ends with Z).
    expect(meeting.createdAt.endsWith('Z')).toBe(true);
  });

  it('uses the org default timezone when none is supplied', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: { type: 'INSTANT', title: 'Default tz', durationMinutes: 15 },
    });
    expect(res.status).toBe(201);
    expect((res.body['meeting'] as { timezone: string }).timezone).toBe(
      'Asia/Kolkata',
    );
  });

  it('edge: non-positive duration → 400 INVALID_DURATION', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Bad',
        durationMinutes: 0,
        timezone: 'Asia/Kolkata',
      },
    });
    // class-validator rejects @Min(1) at the boundary with VALIDATION_FAILED.
    expect(res.status).toBe(400);
    expect(['INVALID_DURATION', 'VALIDATION_FAILED']).toContain(
      res.body['code'],
    );
  });

  it('edge: past startsAt → 400 MEETING_START_IN_PAST', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'SCHEDULED',
        title: 'Past',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('MEETING_START_IN_PAST');
  });

  it('edge: bad IANA timezone → 400 INVALID_TIMEZONE', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Bad tz',
        durationMinutes: 30,
        timezone: 'Mars/Phobos',
      },
    });
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('INVALID_TIMEZONE');
  });

  it('start then end transitions a scheduled meeting (409 on invalid transition)', async () => {
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Lifecycle',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: futureIso(5),
    });
    const started = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/start`,
      { token: org.owner.accessToken },
    );
    expect(started.status).toBe(200);
    expect((started.body['meeting'] as { status: string }).status).toBe(
      'STARTED',
    );
    // start again → 409
    const again = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/start`,
      { token: org.owner.accessToken },
    );
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('INVALID_MEETING_STATE');

    const ended = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/meetings/${meeting.id}/end`,
      { token: org.owner.accessToken },
    );
    expect(ended.status).toBe(200);
    expect((ended.body['meeting'] as { status: string }).status).toBe('ENDED');
  });

  it('Participant role cannot create a meeting → 403 PERMISSION_DENIED', async () => {
    const { addMember } = await import('./helpers.js');
    const participant = await addMember(h, org, 'PARTICIPANT', {
      displayName: 'Client',
    });
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: participant.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Nope',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });
});
