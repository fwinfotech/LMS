import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getUsage,
  runRefresh,
  seedHeldSession,
  seedPresence,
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
 * T024 — US7 server-authoritative, idempotent refresh + freshness (SC-009). Double-run yields
 * identical fact rows (no double-count, via the @@unique upsert key); a read returns asOf within
 * the freshness window; a missed/changed run is reconciled by the next run past the watermark.
 */
describe('US7 — refresh idempotency, freshness & recovery', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  const day = new Date('2026-06-09T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    const s1 = await seedHeldSession(h, org, { day });
    await seedPresence(h, org, s1, 'acct:a', day);
  });

  afterAll(async () => {
    await h.close();
  });

  it('SC-009: a re-run over the same source data yields IDENTICAL fact rows (no double-count)', async () => {
    await runRefresh(h);
    const after1 = await h.prisma.analyticsDailyFact.findMany({
      where: { organizationId: org.orgId, metricKey: 'meeting.held', scopeKey: 'org' },
      orderBy: { bucketDate: 'asc' },
      select: { bucketDate: true, valueNumeric: true },
    });
    await runRefresh(h);
    const after2 = await h.prisma.analyticsDailyFact.findMany({
      where: { organizationId: org.orgId, metricKey: 'meeting.held', scopeKey: 'org' },
      orderBy: { bucketDate: 'asc' },
      select: { bucketDate: true, valueNumeric: true },
    });
    expect(after2).toEqual(after1);
    // exactly one held-meeting fact for the day, value 1 (no double-count across two runs).
    expect(after2.length).toBe(1);
    expect(after2[0]?.valueNumeric).toBe(1);
  });

  it('SC-009: a read reports asOf = the last SUCCEEDED run finishedAt within the 900s window', async () => {
    await runRefresh(h);
    const res = await getUsage(h, org.orgId, admin.accessToken, '?preset=last30');
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.asOf).not.toBeNull();
    const asOf = new Date(report.asOf as string).getTime();
    expect(Date.now() - asOf).toBeLessThan(report.freshnessWindowSeconds * 1000);

    const lastRun = await h.prisma.analyticsRefreshRun.findFirst({
      where: { status: 'SUCCEEDED', finishedAt: { not: null } },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    });
    expect(report.asOf).toBe(lastRun?.finishedAt?.toISOString());
  });

  it('SC-009: a refresh writes a SUCCEEDED AnalyticsRefreshRun ledger row (the as-of source)', async () => {
    const runs = await h.prisma.analyticsRefreshRun.findMany({
      where: { status: 'SUCCEEDED' },
    });
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((r) => r.finishedAt !== null)).toBe(true);
  });

  it('SC-009: new activity past the watermark is reconciled by the next run (recovery)', async () => {
    const s2 = await seedHeldSession(h, org, { day });
    await seedPresence(h, org, s2, 'acct:b', day);
    await runRefresh(h);
    const res = await getUsage(h, org.orgId, admin.accessToken, '?from=2026-06-01&to=2026-06-30');
    const report = res.body as unknown as AnalyticsReportDto;
    // two held meetings now reconciled into the facts.
    expect(report.totals.find((t) => t.metricKey === 'meeting.held')?.value).toBe(2);
  });
});
