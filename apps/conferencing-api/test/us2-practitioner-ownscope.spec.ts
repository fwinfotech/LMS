import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getPractitioner,
  getUsage,
  runRefresh,
  seedAttendance,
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
 * T031 — US2 practitioner own-scope productivity (SC-004). Own scope only; a crafted cross-scope
 * request is DENIED at the data-access layer (recorded analytics.action_denied), not hidden;
 * reconciles with the host's own records; content-free.
 */
describe('US2 — practitioner own-scope productivity', () => {
  let h: Harness;
  let org: TestOrg;
  let host1: TestMember;
  let host2: TestMember;
  let admin: TestMember;
  const day = new Date('2026-06-07T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    host1 = await addMember(h, org, 'HOST');
    host2 = await addMember(h, org, 'HOST');
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    // host1: one held session, present attendance for one client.
    const s1 = await seedHeldSession(h, org, { day, hostAccountId: host1.accountId });
    await seedPresence(h, org, s1, 'acct:h1c1', day);
    await seedAttendance(h, org, s1, {
      identityKey: 'acct:h1c1',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    // host2: a separate held session (must never appear in host1's report).
    const s2 = await seedHeldSession(h, org, { day, hostAccountId: host2.accountId });
    await seedPresence(h, org, s2, 'acct:h2c1', day);
    await seedAttendance(h, org, s2, {
      identityKey: 'acct:h2c1',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS1: a HOST sees only its own scope (scope:"host:<self>")', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      host1.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.scope).toBe(`host:${host1.accountId}`);
    // host1's one held meeting; host2's is excluded.
    expect(report.totals.find((t) => t.metricKey === 'meeting.held')?.value).toBe(1);
  });

  it('US2-AS2: the vertical-emphasized own metric is present (default THERAPY → therapy.recurrence)', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      host1.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.vertical).toBe('THERAPY');
    expect(report.totals.some((t) => t.metricKey === 'therapy.recurrence')).toBe(true);
  });

  it('US2-AS3 / SC-004: a HOST naming ANOTHER host is DENIED (403) and recorded analytics.action_denied', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      host1.accessToken,
      `?from=2026-06-01&to=2026-06-30&hostAccountId=${host2.accountId}`,
    );
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('ANALYTICS_SCOPE_DENIED');
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'analytics.action_denied',
      actorAccountId: host1.accountId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('US2-AS3 / SC-004: a HOST requesting the org-wide usage surface is DENIED (403)', async () => {
    const res = await getUsage(h, org.orgId, host1.accessToken, '?preset=last30');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('ANALYTICS_SCOPE_DENIED');
  });

  it('US2-AS4: Owner/Admin may view a named host; the host scope reconciles with the host records', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      admin.accessToken,
      `?from=2026-06-01&to=2026-06-30&hostAccountId=${host1.accountId}`,
    );
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.scope).toBe(`host:${host1.accountId}`);
    expect(report.totals.find((t) => t.metricKey === 'attendance.present')?.value).toBe(1);
  });

  it('US2-AS5: the response carries metrics only — no content fields', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      host1.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/bodyText|message|displayName|content|storageKey/i);
  });
});
