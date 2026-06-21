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
 * T028 — tenant isolation on the analytics surfaces (SC-010). A foreign/non-member :orgId → 404;
 * org A never sees org B's facts/metrics.
 */
describe('Analytics tenant isolation (SC-010)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let adminA: TestMember;
  const day = new Date('2026-06-08T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    adminA = await addMember(h, orgA, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    // Only org B has activity.
    const sB = await seedHeldSession(h, orgB, { day });
    await seedPresence(h, orgB, sB, 'acct:b1', day);
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a member of org A reading org B usage → 404 (foreign org, indistinguishable from nonexistent)', async () => {
    const res = await getUsage(h, orgB.orgId, adminA.accessToken, '?preset=last30');
    expect(res.status).toBe(404);
  });

  it('org A (no activity) sees zero of org B metrics on its OWN surface', async () => {
    const res = await getUsage(h, orgA.orgId, adminA.accessToken, '?from=2026-06-01&to=2026-06-30');
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    // org A has no held meetings; org B's held meeting must NOT leak in.
    expect(report.totals.find((t) => t.metricKey === 'meeting.held')?.value).toBe(0);
    expect(report.series).toEqual([]);
  });

  it("org B's facts exist but carry org B's id only (no cross-org rows)", async () => {
    const aFacts = await h.prisma.analyticsDailyFact.count({
      where: { organizationId: orgA.orgId },
    });
    const bFacts = await h.prisma.analyticsDailyFact.count({
      where: { organizationId: orgB.orgId },
    });
    expect(aFacts).toBe(0);
    expect(bFacts).toBeGreaterThan(0);
  });
});
