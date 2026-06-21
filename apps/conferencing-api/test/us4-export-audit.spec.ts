import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  baselineWatermark,
  postExport,
  runRefresh,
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
 * T037 — US4 audited export (SC-008). The export reflects the range, is content-free + suppression-
 * applied, writes an analytics.exported audit event AND an AnalyticsExport trail row (no unaudited
 * path), respects scope (HOST own-scope), and never spans another org. Empty range → valid empty
 * artifact (rowCount 0), still audited. from > to → 409.
 */
describe('US4 — date-range filter + audited export', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  let host: TestMember;
  let orgB: TestOrg;
  const day = new Date('2026-06-05T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    host = await addMember(h, org, 'HOST');

    await baselineWatermark(h);
    const s = await seedHeldSession(h, org, { day, hostAccountId: host.accountId });
    await seedPresence(h, org, s, 'acct:c1', day);
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US4-AS1/AS3 / SC-008: a USAGE CSV export returns CSV + writes the audit event AND the trail row', async () => {
    const res = await postExport(h, org.orgId, admin.accessToken, {
      reportKind: 'USAGE',
      format: 'csv',
      from: '2026-06-01',
      to: '2026-06-30',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.text).toContain('metric_key');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'analytics.exported',
      actorAccountId: admin.accountId,
    });
    expect(events.length).toBeGreaterThan(0);

    const trail = await h.prisma.analyticsExport.findMany({
      where: {
        organizationId: org.orgId,
        reportKind: 'USAGE',
        exportedByAccountId: admin.accountId,
      },
    });
    expect(trail.length).toBeGreaterThan(0);
    expect(trail[0]?.format).toBe('CSV');
  });

  it('US4-AS1: a PDF export returns application/pdf bytes', async () => {
    const res = await postExport(h, org.orgId, admin.accessToken, {
      reportKind: 'USAGE',
      format: 'pdf',
      preset: 'last30',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
    expect(res.text.startsWith('%PDF-1.4')).toBe(true);
  });

  it('US4-AS4: a HOST may export PRACTITIONER (own-scope) but NOT org-wide USAGE', async () => {
    const own = await postExport(h, org.orgId, host.accessToken, {
      reportKind: 'PRACTITIONER',
      format: 'csv',
      preset: 'last30',
    });
    expect(own.status).toBe(200);

    const orgWide = await postExport(h, org.orgId, host.accessToken, {
      reportKind: 'USAGE',
      format: 'csv',
      preset: 'last30',
    });
    expect(orgWide.status).toBe(403);
  });

  it('US4-AS4: a HOST exporting REVENUE is denied (billing-gated)', async () => {
    const res = await postExport(h, org.orgId, host.accessToken, {
      reportKind: 'REVENUE',
      format: 'csv',
      preset: 'last30',
    });
    expect(res.status).toBe(403);
  });

  it('US4-AS5 / SC-010: no cross-org export (a member of org A cannot export org B) → 404', async () => {
    const res = await postExport(h, orgB.orgId, admin.accessToken, {
      reportKind: 'USAGE',
      format: 'csv',
      preset: 'last30',
    });
    expect(res.status).toBe(404);
  });

  it('empty range → a valid empty artifact (header-only CSV), still audited (rowCount 0)', async () => {
    const res = await postExport(h, org.orgId, admin.accessToken, {
      reportKind: 'USAGE',
      format: 'csv',
      from: '2020-01-01',
      to: '2020-01-31',
    });
    expect(res.status).toBe(200);
    expect(res.text.trim()).toBe('metric_key,dimension,date,value,cohort_size');
    const trail = await h.prisma.analyticsExport.findFirst({
      where: {
        organizationId: org.orgId,
        exportedByAccountId: admin.accountId,
        rangeFrom: new Date('2020-01-01T00:00:00.000Z'),
      },
    });
    expect(trail?.rowCount).toBe(0);
  });

  it('from > to → 409 INVALID_DATE_RANGE (never coerced)', async () => {
    const res = await postExport(h, org.orgId, admin.accessToken, {
      reportKind: 'USAGE',
      format: 'csv',
      from: '2026-06-30',
      to: '2026-06-01',
    });
    expect(res.status).toBe(409);
  });
});
