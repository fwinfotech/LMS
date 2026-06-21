import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  dayKey,
  getUsage,
  runRefresh,
  seedAttendance,
  seedCancelledOccurrence,
  seedHeldSession,
  seedPresence,
  seedRecording,
} from './analytics-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

/**
 * T025 — US1 org-wide core usage metrics (US1-AS1/AS3/AS6, SC-002). Core metrics for the range,
 * scope:"org"; range filtering incl. empty; asOf within 900s; reads from facts only.
 */
describe('US1 — org-wide core usage metrics', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  // Use a fixed mid-month day so range filtering is deterministic.
  const day = new Date('2026-06-10T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    const s1 = await seedHeldSession(h, org, { day, durationMin: 30 });
    const s2 = await seedHeldSession(h, org, { day, durationMin: 60 });
    await seedCancelledOccurrence(h, org, day);
    await seedPresence(h, org, s1, 'acct:u1', day);
    await seedPresence(h, org, s1, 'acct:u2', day);
    await seedPresence(h, org, s2, 'acct:u1', day);
    await seedAttendance(h, org, s1, {
      identityKey: 'acct:u1',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    await seedAttendance(h, org, s1, {
      identityKey: 'acct:u2',
      verdict: 'ABSENT',
      firstJoinAt: null,
    });
    await seedRecording(h, org, s1, { stoppedAt: day, durationMs: 600_000 });

    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  function totalOf(report: AnalyticsReportDto, metricKey: string): number | undefined {
    return report.totals.find((t) => t.metricKey === metricKey)?.value;
  }

  it('US1-AS1: returns the core usage metric set scope:"org" for the range', async () => {
    const range = `?from=2026-06-01&to=2026-06-30`;
    const res = await getUsage(h, org.orgId, admin.accessToken, range);
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.scope).toBe('org');
    // meeting.held = 2 held occurrences; meeting.cancelled = 1; user.active = 2 distinct identities.
    expect(totalOf(report, 'meeting.held')).toBe(2);
    expect(totalOf(report, 'meeting.cancelled')).toBe(1);
    expect(totalOf(report, 'user.active')).toBe(2);
    // recording.count = 1; session.durationSec = 30m + 60m = 5400s.
    expect(totalOf(report, 'recording.count')).toBe(1);
    expect(totalOf(report, 'session.durationSec')).toBe(5400);
  });

  it('US1-AS6: reports an asOf freshness timestamp + a 900s window', async () => {
    const res = await getUsage(h, org.orgId, admin.accessToken, `?preset=last30`);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.freshnessWindowSeconds).toBe(900);
    expect(report.asOf).not.toBeNull();
  });

  it('US1-AS3 / SC-002: an out-of-window range yields a valid empty result (not an error)', async () => {
    const res = await getUsage(h, org.orgId, admin.accessToken, `?from=2020-01-01&to=2020-01-31`);
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    // No per-day series for a no-activity range (valid empty result, never an error/stale value).
    expect(report.series).toEqual([]);
    // A count metric rolls up to 0 over an empty range (a valid empty, not a stale prior value).
    expect(report.totals.find((t) => t.metricKey === 'meeting.held')?.value).toBe(0);
  });

  it('SC-002: from > to → 409 INVALID_DATE_RANGE (never coerced)', async () => {
    const res = await getUsage(h, org.orgId, admin.accessToken, `?from=2026-06-30&to=2026-06-01`);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('INVALID_DATE_RANGE');
  });

  it('reconciles meeting.held with the held-occurrence count (SC-001)', async () => {
    const expected = await h.prisma.meetingOccurrence.count({
      where: { organizationId: org.orgId, status: 'ENDED' },
    });
    const res = await getUsage(h, org.orgId, admin.accessToken, `?from=2026-06-01&to=2026-06-30`);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'meeting.held')).toBe(expected);
  });

  it('day-buckets in the range (the held day is within the report series)', async () => {
    const res = await getUsage(h, org.orgId, admin.accessToken, `?from=2026-06-01&to=2026-06-30`);
    const report = res.body as unknown as AnalyticsReportDto;
    const held = report.series.find((s) => s.metricKey === 'meeting.held');
    expect(held?.points.some((p) => p.date === dayKey(day))).toBe(true);
  });
});
