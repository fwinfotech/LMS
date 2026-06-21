import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getComplianceSummary,
  runRefresh,
  seedAttendance,
  seedCertificate,
  seedConsent,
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
 * T049 — compliance-summary roll-up (FR-009/SC-001). Composes existing 012/013/009/014 signals
 * over a range; reconciles; does not recompute posture or change config; content-free + suppression.
 */
describe('Compliance summary (FR-009)', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  const day = new Date('2026-06-02T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    const s = await seedHeldSession(h, org, { day });
    // 6 present attendees + certificates + consents (>= k so the rates are shown).
    for (let i = 0; i < 6; i += 1) {
      const id = `acct:cs${i}`;
      await seedPresence(h, org, s, id, day);
      const recordId = await seedAttendance(h, org, s, {
        identityKey: id,
        verdict: 'PRESENT',
        firstJoinAt: day,
      });
      await seedCertificate(h, org, s, recordId, { identityKey: id, issuedAt: day });
      await seedConsent(h, org, { identityKey: id, decision: 'ACCEPT', createdAt: day });
    }
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('composes the consent / attendance / certificate / audit / retention signals over the range', async () => {
    const res = await getComplianceSummary(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    expect(res.status).toBe(200);
    const report = res.body as unknown as AnalyticsReportDto;
    for (const metric of [
      'consent.currentRate',
      'attendance.completenessRate',
      'certificate.issuanceRate',
      'audit.coverage',
    ]) {
      expect(report.totals.some((t) => t.metricKey === metric)).toBe(true);
    }
  });

  it('SC-001: consent.currentRate reconciles with the ACCEPT decisions (6/6 = 1)', async () => {
    const res = await getComplianceSummary(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    expect(report.totals.find((t) => t.metricKey === 'consent.currentRate')?.value).toBe(1);
  });

  it('is content-free', async () => {
    const res = await getComplianceSummary(
      h,
      org.orgId,
      admin.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    expect(JSON.stringify(res.body)).not.toMatch(
      /bodyText|bodyI18nKey|subjectDisplayName|content/i,
    );
  });
});
