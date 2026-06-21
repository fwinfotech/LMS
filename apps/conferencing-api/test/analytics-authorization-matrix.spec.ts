import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  baselineWatermark,
  getComplianceSummary,
  getPractitioner,
  getRevenue,
  getUsage,
  getVertical,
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
 * T050 — cross-surface authorization matrix (SC-011). Owner/Admin org-wide; HOST own-scope;
 * revenue billing-gated; PARTICIPANT/ASSISTANT denied (no analytics:read); Auditor read-only
 * (it holds the read and can mutate nothing — no analytics mutation exists).
 */
describe('Analytics authorization matrix (SC-011)', () => {
  let h: Harness;
  let org: TestOrg;
  let owner: TestOrg['owner'];
  let admin: TestMember;
  let auditor: TestMember;
  let host: TestMember;
  let participant: TestMember;
  const day = new Date('2026-06-01T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    owner = org.owner;
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    auditor = await addMember(h, org, 'AUDITOR');
    host = await addMember(h, org, 'HOST');
    participant = await addMember(h, org, 'PARTICIPANT');

    await baselineWatermark(h);
    const s = await seedHeldSession(h, org, { day, hostAccountId: host.accountId });
    await seedPresence(h, org, s, 'acct:p1', day);
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('Owner & Admin read the org-wide usage surface (200)', async () => {
    expect((await getUsage(h, org.orgId, owner.accessToken, '?preset=last30')).status).toBe(200);
    expect((await getUsage(h, org.orgId, admin.accessToken, '?preset=last30')).status).toBe(200);
  });

  it('Auditor reads usage (read-only) — 200', async () => {
    expect((await getUsage(h, org.orgId, auditor.accessToken, '?preset=last30')).status).toBe(200);
  });

  it('HOST is denied the org-wide usage surface but reads its own practitioner scope', async () => {
    expect((await getUsage(h, org.orgId, host.accessToken, '?preset=last30')).status).toBe(403);
    expect((await getPractitioner(h, org.orgId, host.accessToken, '?preset=last30')).status).toBe(
      200,
    );
  });

  it('PARTICIPANT (no analytics:read) is denied every surface (403 PERMISSION_DENIED)', async () => {
    for (const get of [getUsage, getPractitioner, getVertical, getComplianceSummary]) {
      const res = await get(h, org.orgId, participant.accessToken, '?preset=last30');
      expect(res.status).toBe(403);
    }
  });

  it('revenue is billing-gated: Owner/Admin/Auditor 200; HOST denied', async () => {
    expect((await getRevenue(h, org.orgId, owner.accessToken, '?preset=last30')).status).toBe(200);
    expect((await getRevenue(h, org.orgId, admin.accessToken, '?preset=last30')).status).toBe(200);
    expect((await getRevenue(h, org.orgId, auditor.accessToken, '?preset=last30')).status).toBe(
      200,
    );
    expect((await getRevenue(h, org.orgId, host.accessToken, '?preset=last30')).status).toBe(403);
  });

  it('the vertical + compliance surfaces are readable by the org-wide roles', async () => {
    expect((await getVertical(h, org.orgId, admin.accessToken, '?preset=last30')).status).toBe(200);
    expect(
      (await getComplianceSummary(h, org.orgId, auditor.accessToken, '?preset=last30')).status,
    ).toBe(200);
  });
});
