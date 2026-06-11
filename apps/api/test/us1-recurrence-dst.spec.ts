/**
 * T034 — US1 CRITICAL PATH (SC-003): recurrence + DST correctness.
 * US1-AS1: weekly Tuesdays 16:00 Asia/Kolkata ×8 → exactly 8 occurrences on
 * consecutive Tuesdays, each storing absolute UTC + tz, meeting.created
 * audited. US1-AS2: a series spanning a DST transition in America/New_York
 * keeps each occurrence's wall-clock "16:00" while the UTC instant shifts.
 * Edge cases: RECURRENCE_EMPTY, INVALID_RECURRENCE_RULE, horizon cap.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetApiEnvCache } from '../src/config/env.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting } from './meetings-helpers.js';

/** Next given weekday (0=Sun..6=Sat) at HH:00 local, formatted wall-clock. */
function nextWeekdayLocal(weekday: number, hour: number): string {
  const now = new Date();
  const d = new Date(now);
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
  const yyyy = d.getFullYear();
  const mm = `${d.getMonth() + 1}`.padStart(2, '0');
  const dd = `${d.getDate()}`.padStart(2, '0');
  const hh = `${hour}`.padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:00`;
}

describe('US1 — recurrence & DST (T034, CRITICAL PATH)', () => {
  let h: Harness;
  let org: TestOrg;

  const prevHorizon = process.env['MEETINGS_MATERIALIZE_HORIZON_DAYS'];

  beforeAll(async () => {
    // Widen the materialization horizon so a DST-boundary series (which may sit
    // beyond the 90-day default) materializes within the test window. The
    // horizon cap itself is asserted separately ("unbounded rule" test).
    process.env['MEETINGS_MATERIALIZE_HORIZON_DAYS'] = '3650';
    resetApiEnvCache();
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
    if (prevHorizon === undefined) {
      delete process.env['MEETINGS_MATERIALIZE_HORIZON_DAYS'];
    } else {
      process.env['MEETINGS_MATERIALIZE_HORIZON_DAYS'] = prevHorizon;
    }
    resetApiEnvCache();
  });

  it('US1-AS1: weekly Tuesdays 16:00 ×8 → exactly 8 occurrences, UTC+tz, audited', async () => {
    // Tuesday = 2. byWeekday uses 0=MO..6=SU, so Tuesday = 1.
    const firstStartLocal = nextWeekdayLocal(2, 16);
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Weekly therapy',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [1], count: 8 },
    });
    expect(meeting.occurrences).toHaveLength(8);
    // Consecutive Tuesdays, 7 days apart, each a valid UTC instant.
    const starts = meeting.occurrences
      .map((o) => new Date(o.startsAt).getTime())
      .sort((a, b) => a - b);
    for (let i = 1; i < starts.length; i += 1) {
      const deltaDays = (starts[i]! - starts[i - 1]!) / 86_400_000;
      expect(deltaDays).toBeCloseTo(7, 5);
    }
    const created = await findAuditEvents(h, {
      action: 'meeting.created',
      targetId: meeting.id,
    });
    expect(created).toHaveLength(1);
  });

  it('US1-AS2: DST series in America/New_York keeps wall-clock 16:00, UTC shifts', async () => {
    // Anchor on a Tuesday before the US spring-forward (2nd Sun of March).
    // Use an explicit date safely before+after a DST boundary: 2027-03-02..
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'DST series',
      durationMinutes: 30,
      timezone: 'America/New_York',
      firstStartLocal: '2027-03-02T16:00', // Tuesday, EST (UTC-5)
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [1], count: 4 },
    });
    expect(meeting.occurrences).toHaveLength(4);
    // Each occurrence's wall-clock hour in America/New_York must be 16.
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      hour12: false,
    });
    for (const occ of meeting.occurrences) {
      const hour = fmt.format(new Date(occ.startsAt));
      // 24h format "16".
      expect(['16']).toContain(hour);
    }
    // The UTC instant must differ across the DST boundary: pre-DST is UTC-5
    // (21:00Z), post-DST is UTC-4 (20:00Z). Collect the distinct UTC hours.
    const utcHours = new Set(
      meeting.occurrences.map((o) => new Date(o.startsAt).getUTCHours()),
    );
    expect(utcHours.size).toBeGreaterThanOrEqual(2);
  });

  it('edge: zero-occurrence rule → 400 RECURRENCE_EMPTY', async () => {
    // until is before the first start ⇒ no occurrences.
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'RECURRING',
        title: 'Empty',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        firstStartLocal: '2030-01-01T10:00',
        recurrence: {
          freq: 'WEEKLY',
          interval: 1,
          byWeekday: [1],
          until: '2029-01-01T00:00:00Z',
        },
      },
    });
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('RECURRENCE_EMPTY');
  });

  it('count-bounded rule materializes exactly `count` occurrences (finite)', async () => {
    const firstStartLocal = nextWeekdayLocal(3, 10);
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Bounded',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [2], count: 12 },
    });
    expect(meeting.occurrences).toHaveLength(12);
  });

  it('edge: invalid weekday index → 400 INVALID_RECURRENCE_RULE or VALIDATION_FAILED', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'RECURRING',
        title: 'Bad rule',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        firstStartLocal: nextWeekdayLocal(2, 10),
        recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [99] },
      },
    });
    expect(res.status).toBe(400);
    expect(['INVALID_RECURRENCE_RULE', 'VALIDATION_FAILED']).toContain(
      res.body['code'],
    );
  });
});

describe('US1 — unbounded rule capped at the default horizon (R6)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    // Default 90-day horizon (no override) — an unbounded weekly rule yields a
    // small finite count (~13), proving materialization is horizon-capped.
    resetApiEnvCache();
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('unbounded weekly rule → finite occurrences within the 90-day horizon', async () => {
    const now = new Date();
    const next = new Date(now);
    next.setDate(next.getDate() + ((3 - next.getDay() + 7) % 7 || 7));
    const firstStartLocal = `${next.getFullYear()}-${`${next.getMonth() + 1}`.padStart(2, '0')}-${`${next.getDate()}`.padStart(2, '0')}T10:00`;
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'RECURRING',
      title: 'Unbounded',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      firstStartLocal,
      recurrence: { freq: 'WEEKLY', interval: 1, byWeekday: [2] },
    });
    expect(meeting.occurrences.length).toBeGreaterThan(0);
    expect(meeting.occurrences.length).toBeLessThanOrEqual(14);
  });
});
