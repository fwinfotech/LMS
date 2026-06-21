import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getRevenue,
  runRefresh,
  seedBilling,
  seedHeldSession,
  seedPresence,
} from './analytics-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

/**
 * T034 — US3 revenue per active seat, billing-gated (SC-005). Aggregates only; reconciles with
 * 015 records; billing-gated (a non-billing role → 403, recorded analytics.action_denied);
 * org-isolated.
 */
describe('US3 — revenue per active seat (billing-gated)', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  let host: TestMember;
  const day = new Date('2026-06-06T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    host = await addMember(h, org, 'HOST');

    await baselineWatermark(h);
    // 5 active distinct users (>= k so the per-seat aggregate is shown), 10 granted seats,
    // a 50000-minor invoice on the day.
    const s = await seedHeldSession(h, org, { day });
    for (let i = 0; i < 5; i += 1) {
      await seedPresence(h, org, s, `acct:seat${i}`, day);
    }
    await seedBilling(h, org, { seats: 10, invoiceTotalMinor: 50000, issuedAt: day });
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US3-AS1: an Owner/Admin sees revenue.perActiveSeat + seat aggregates (aggregates only)', async () => {
    const res = await getRevenue(h, org.orgId, admin.accessToken, '?from=2026-06-01&to=2026-06-30');
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.totals.some((t) => t.metricKey === 'revenue.perActiveSeat')).toBe(true);
    expect(report.totals.some((t) => t.metricKey === 'seat.granted')).toBe(true);
    expect(report.totals.some((t) => t.metricKey === 'seat.activeUsed')).toBe(true);
  });

  it('US3-AS2 / SC-005: seat.granted reconciles with Subscription.seats + active SeatGrant', async () => {
    const res = await getRevenue(h, org.orgId, admin.accessToken, '?from=2026-06-01&to=2026-06-30');
    const report = res.body as unknown as AnalyticsReportDto;
    // seat.granted is a per-day snapshot; assert the day point equals the granted seats (10).
    const granted = report.series.find((s) => s.metricKey === 'seat.granted');
    expect(granted?.points.some((p) => p.value === 10)).toBe(true);
  });

  it('US3-AS3 / SC-005: a HOST (no billing:read) → 403 PERMISSION_DENIED is not given — recorded analytics.action_denied at 403', async () => {
    const res = await getRevenue(h, org.orgId, host.accessToken, '?from=2026-06-01&to=2026-06-30');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('ANALYTICS_SCOPE_DENIED');
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'analytics.action_denied',
      actorAccountId: host.accountId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('US3-AS4: revenue figures are aggregates — no individual payment detail/content in the payload', async () => {
    const res = await getRevenue(h, org.orgId, admin.accessToken, '?from=2026-06-01&to=2026-06-30');
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/invoiceNumber|paymentMethod|card|gstin|processorSubscriptionRef/i);
  });
});
