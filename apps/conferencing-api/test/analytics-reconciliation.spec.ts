import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getUsage,
  runRefresh,
  seedArrival,
  seedAttendance,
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
 * T026 — per-metric reconciliation (SC-001). Every core metric equals the source-record value for
 * the same scope/range (analytics are derived, never re-entered).
 */
describe('Analytics reconciliation with source records (SC-001)', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  const day = new Date('2026-05-30T05:30:00.000Z');
  const range = '?from=2026-05-01&to=2026-06-30';

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    const s = await seedHeldSession(h, org, { day, durationMin: 30 });
    // attendance: 2 present, 1 absent.
    await seedPresence(h, org, s, 'acct:r1', day);
    await seedPresence(h, org, s, 'acct:r2', day);
    await seedAttendance(h, org, s, {
      identityKey: 'acct:r1',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    await seedAttendance(h, org, s, {
      identityKey: 'acct:r2',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    await seedAttendance(h, org, s, {
      identityKey: 'acct:r3',
      verdict: 'ABSENT',
      firstJoinAt: null,
    });
    // recordings: 1 finalized.
    await seedRecording(h, org, s, { stoppedAt: day, durationMs: 300_000 });
    // arrivals: 2 admitted of 3 → invite-to-join.
    await seedArrival(h, org, s, { identityKey: 'acct:r1', admitted: true, day });
    await seedArrival(h, org, s, { identityKey: 'acct:r2', admitted: true, day });
    await seedArrival(h, org, s, { identityKey: 'acct:r3', admitted: false, day });
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  function totalOf(report: AnalyticsReportDto, metricKey: string): number | undefined {
    return report.totals.find((t) => t.metricKey === metricKey)?.value;
  }

  it('meeting.held == ENDED-occurrence count', async () => {
    const expected = await h.prisma.meetingOccurrence.count({
      where: { organizationId: org.orgId, status: 'ENDED' },
    });
    const report = (await getUsage(h, org.orgId, admin.accessToken, range))
      .body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'meeting.held')).toBe(expected);
  });

  it('attendance.present == PRESENT AttendanceRecord count', async () => {
    const expected = await h.prisma.vmAttendanceRecord.count({
      where: { organizationId: org.orgId, derivedVerdict: 'PRESENT' },
    });
    const report = (await getUsage(h, org.orgId, admin.accessToken, range))
      .body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'attendance.present')).toBe(expected);
    expect(totalOf(report, 'attendance.present')).toBe(2);
  });

  it('attendance.absent == ABSENT AttendanceRecord count', async () => {
    const report = (await getUsage(h, org.orgId, admin.accessToken, range))
      .body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'attendance.absent')).toBe(1);
  });

  it('recording.count == FINALIZED Recording count', async () => {
    const expected = await h.prisma.vmRecording.count({
      where: { organizationId: org.orgId, status: 'FINALIZED' },
    });
    const report = (await getUsage(h, org.orgId, admin.accessToken, range))
      .body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'recording.count')).toBe(expected);
  });

  it('user.active == distinct media-presence identities', async () => {
    const report = (await getUsage(h, org.orgId, admin.accessToken, range))
      .body as unknown as AnalyticsReportDto;
    expect(totalOf(report, 'user.active')).toBe(2);
  });
});
