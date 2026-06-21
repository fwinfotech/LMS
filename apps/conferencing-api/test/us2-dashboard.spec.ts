/**
 * T039 — US2 (SC-008/SC-013, FR-020): the HTTP dashboard. Activity + counts + health +
 * checklist summary, scoped to the org; recent activity is the redacted 009 explorer
 * slice; cross-tenant invisible; viewing changes no state; 403 for a non-permitted role.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getDashboard, putRetention } from './admin-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

interface DashboardBody {
  counts: {
    members: number;
    upcomingMeetings: number;
    activeMeetings: number;
    recordings: number;
    openComplianceItems: number;
  };
  recentActivity: { action: string }[];
  health: { score: number; band: string };
  checklistSummary: { pass: number; attention: number };
}

describe('US2 — org dashboard (T039, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    // Drive some activity in org A (a retention change → an admin.retention.updated event).
    await putRetention(h, org.orgId, org.owner.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 30,
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS1/AS2: counts + recentActivity + health + checklistSummary', async () => {
    const res = await getDashboard(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const body = res.body as unknown as DashboardBody;
    expect(body.counts.members).toBeGreaterThanOrEqual(1);
    expect(typeof body.counts.openComplianceItems).toBe('number');
    expect(Array.isArray(body.recentActivity)).toBe(true);
    // The recent activity includes the admin config change (the 009 explorer slice).
    expect(body.recentActivity.some((e) => e.action === 'admin.retention.updated')).toBe(true);
    expect(['GOOD', 'FAIR', 'AT_RISK']).toContain(body.health.band);
    expect(body.checklistSummary.attention).toBe(body.counts.openComplianceItems);
  });

  it('US2-AS4 cross-tenant: org B viewer sees only org B (never org A) → org A activity absent', async () => {
    const foreign = await getDashboard(h, org.orgId, orgB.owner.accessToken);
    expect(foreign.status).toBe(404); // org B cannot read org A's dashboard at all

    const own = await getDashboard(h, orgB.orgId, orgB.owner.accessToken);
    expect(own.status).toBe(200);
    const body = own.body as unknown as DashboardBody;
    expect(body.recentActivity.some((e) => e.action === 'admin.retention.updated')).toBe(false);
  });

  it('US2-AS5 read-only: viewing the dashboard writes no audit event', async () => {
    const before = await h.prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    await getDashboard(h, org.orgId, org.owner.accessToken);
    await getDashboard(h, org.orgId, org.owner.accessToken);
    const after = await h.prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    expect(after).toBe(before); // no write by a GET (the chain verify is composed, not run)
  });

  it('403: a non-org:settings:read role (Participant) → 403', async () => {
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const res = await getDashboard(h, org.orgId, participant.accessToken);
    expect(res.status).toBe(403);
  });
});
