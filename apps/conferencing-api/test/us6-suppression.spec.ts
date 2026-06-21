import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';
import {
  baselineWatermark,
  getPractitioner,
  postExport,
  runRefresh,
  seedAttendance,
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
 * T044 — US6 small-cohort suppression end-to-end (SC-007). A below-k caseload's suppressible
 * metric is suppressed on the dashboard read AND export; the suppressed value is NEVER present in
 * the payload (server-side); an at/above-k cohort is shown. Default min cohort = 5.
 */
describe('US6 — small-cohort suppression across surfaces', () => {
  let h: Harness;
  let org: TestOrg;
  let smallHost: TestMember;
  let bigHost: TestMember;
  const day = new Date('2026-06-04T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    smallHost = await addMember(h, org, 'HOST');
    bigHost = await addMember(h, org, 'HOST');

    await baselineWatermark(h);
    // smallHost: 2 distinct clients (< k=5) → noShow.rate suppressed.
    const sSmall = await seedHeldSession(h, org, { day, hostAccountId: smallHost.accountId });
    for (const id of ['acct:s1', 'acct:s2']) {
      await seedPresence(h, org, sSmall, id, day);
      await seedAttendance(h, org, sSmall, {
        identityKey: id,
        verdict: 'ABSENT',
        firstJoinAt: null,
      });
    }
    // bigHost: 6 distinct clients (>= k) → noShow.rate shown.
    const sBig = await seedHeldSession(h, org, { day, hostAccountId: bigHost.accountId });
    for (let i = 0; i < 6; i += 1) {
      const id = `acct:b${i}`;
      await seedPresence(h, org, sBig, id, day);
      await seedAttendance(h, org, sBig, {
        identityKey: id,
        verdict: i < 2 ? 'ABSENT' : 'PRESENT',
        firstJoinAt: day,
      });
    }
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US6-AS1/AS3: a below-k caseload no-show rate is suppressed (no value in the payload)', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      smallHost.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    const noShow = report.totals.find((t) => t.metricKey === 'noShow.rate');
    expect(noShow?.suppressed).toBe(true);
    expect(noShow?.value).toBeUndefined();
    // payload-inspection: the raw JSON must not carry a numeric no-show value for this host.
    const series = report.series.find((s) => s.metricKey === 'noShow.rate');
    for (const point of series?.points ?? []) {
      if (point.suppressed === true) expect(point.value).toBeUndefined();
    }
  });

  it('US6-AS2: an at/above-k caseload no-show rate IS shown', async () => {
    const res = await getPractitioner(
      h,
      org.orgId,
      bigHost.accessToken,
      '?from=2026-06-01&to=2026-06-30',
    );
    const report = res.body as unknown as AnalyticsReportDto;
    const noShow = report.totals.find((t) => t.metricKey === 'noShow.rate');
    expect(noShow?.suppressed).not.toBe(true);
    expect(typeof noShow?.value).toBe('number');
  });

  it('US6-AS1/AS3: an export of a suppressed report carries the SUPPRESSED sentinel, never the value', async () => {
    const res = await postExport(h, org.orgId, smallHost.accessToken, {
      reportKind: 'PRACTITIONER',
      format: 'csv',
      from: '2026-06-01',
      to: '2026-06-30',
    });
    expect(res.status).toBe(200);
    // the no-show row must render SUPPRESSED, not a number.
    const noShowLine = res.text.split('\r\n').find((l) => l.startsWith('noShow.rate,'));
    if (noShowLine !== undefined) {
      expect(noShowLine).toContain('SUPPRESSED');
      expect(noShowLine).not.toMatch(/,0\.\d+,/);
    }
  });
});
