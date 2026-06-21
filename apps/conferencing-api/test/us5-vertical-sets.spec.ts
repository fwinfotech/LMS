import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getVertical,
  runRefresh,
  seedAttendance,
  seedCertificate,
  seedHeldSession,
  seedPresence,
  seedVertical,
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
 * T046 — US5 vertical-specific report sets (SC-003). The active vertical drives the report set
 * over the SAME shared facts; a ?vertical= override changes the set/labels, not the facts;
 * education.certificateIssuance reconciles with 013 certificates; content-free + suppression.
 */
describe('US5 — vertical-specific report sets', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  const day = new Date('2026-06-03T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    // A fresh org auto-seeds one THERAPY starter template; seed two EDUCATION templates so
    // EDUCATION is the predominant ACTIVE vertical the resolver picks.
    await seedVertical(h, org, 'EDUCATION');
    await seedVertical(h, org, 'EDUCATION');

    // 6 present attendees + certificates (>= k so issuance is shown).
    const s = await seedHeldSession(h, org, { day });
    for (let i = 0; i < 6; i += 1) {
      const id = `acct:e${i}`;
      await seedPresence(h, org, s, id, day);
      const recordId = await seedAttendance(h, org, s, {
        identityKey: id,
        verdict: 'PRESENT',
        firstJoinAt: day,
      });
      await seedCertificate(h, org, s, recordId, { identityKey: id, issuedAt: day });
    }
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS1/AS2: the resolved active vertical (EDUCATION) drives the report set', async () => {
    const res = await getVertical(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.vertical).toBe('EDUCATION');
    expect(report.totals.some((t) => t.metricKey === 'education.certificateIssuance')).toBe(true);
    expect(report.totals.some((t) => t.metricKey === 'attendance.present')).toBe(true);
  });

  it('US5-AS3 / SC-003: a ?vertical=THERAPY override changes the set/labels over the SAME facts', async () => {
    const res = await getVertical(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30&vertical=THERAPY',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.vertical).toBe('THERAPY');
    expect(report.totals.some((t) => t.metricKey === 'therapy.recurrence')).toBe(true);
    // certificate issuance (an EDUCATION metric) is NOT in the THERAPY set.
    expect(report.totals.some((t) => t.metricKey === 'education.certificateIssuance')).toBe(false);
  });

  it('US5-AS4 / SC-001: education.certificateIssuance reconciles with the 013 ISSUED certificates', async () => {
    const issued = await h.prisma.vmCertificate.count({
      where: { organizationId: org.orgId, status: 'ISSUED' },
    });
    expect(issued).toBe(6);
    const res = await getVertical(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    // issuance rate over present is 6/6 = 1 (all present attendees got a certificate).
    expect(report.totals.find((t) => t.metricKey === 'education.certificateIssuance')?.value).toBe(
      1,
    );
  });

  it('US5-AS5: the vertical report is content-free', async () => {
    const res = await getVertical(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/bodyText|verifyTokenHash|subjectDisplayName|content/i);
  });
});
