/**
 * T061 — cross-cutting (SC-013, FR-030): zero cross-organization exposure across EVERY
 * surface. For a viewer of org A, every /orgs/<orgB>/admin/... route → 404; a legal-hold
 * scopeId belonging to org B is unreachable from org A; org A's saved config never
 * appears in org B's reads. Enforced at the data-access layer (TenantPrismaService).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  getCompliance,
  getDashboard,
  getDiagnosticsHealth,
  getDiagnosticsTimeline,
  getMeetingDefaults,
  getRetention,
  listLegalHolds,
  placeLegalHold,
  putMeetingDefaults,
  putRetention,
  seedEndedSession,
} from './admin-helpers.js';

describe('admin tenant isolation (T061, SC-013)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let orgBScopeId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    const scope = await seedEndedSession(h, orgB, new Date());
    orgBScopeId = scope.mediaSessionId;

    // Save distinctive config in org A.
    await putMeetingDefaults(h, orgA.orgId, orgA.owner.accessToken, {
      admissionPolicy: 'OPEN',
      recordingDefault: true,
      layoutMode: 'GRID',
      chatEnabled: false,
      screenSharePolicy: 'EVERYONE',
      reminderOffsetsMinutes: [42],
    });
    await putRetention(h, orgA.orgId, orgA.owner.accessToken, 'CHAT', {
      mode: 'DAYS',
      retentionDays: 7,
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('every /orgs/<orgB>/admin/... route → 404 for an org A viewer (indistinguishable from nonexistent)', async () => {
    const aToken = orgA.owner.accessToken;
    const probes = [
      () => getDashboard(h, orgB.orgId, aToken),
      () => getMeetingDefaults(h, orgB.orgId, aToken),
      () =>
        putMeetingDefaults(h, orgB.orgId, aToken, {
          admissionPolicy: 'WAITING_ROOM',
          recordingDefault: false,
          layoutMode: 'DEFAULT',
          chatEnabled: true,
          screenSharePolicy: 'HOST_ONLY',
          reminderOffsetsMinutes: [],
        }),
      () => getRetention(h, orgB.orgId, aToken),
      () => putRetention(h, orgB.orgId, aToken, 'CHAT', { mode: 'DAYS', retentionDays: 30 }),
      () => listLegalHolds(h, orgB.orgId, aToken),
      () => getDiagnosticsHealth(h, orgB.orgId, aToken),
      () => getDiagnosticsTimeline(h, orgB.orgId, aToken, orgBScopeId),
      () => getCompliance(h, orgB.orgId, aToken),
    ];
    for (const probe of probes) {
      const res = await probe();
      expect(res.status).toBe(404);
    }
  });

  it("a legal-hold scopeId belonging to org B is unreachable from org A (404)", async () => {
    // Place from org A's URL with org B's session id → org A's tenant client cannot see it.
    const res = await placeLegalHold(h, orgA.orgId, orgA.owner.accessToken, {
      dataClass: 'RECORDING',
      scopeType: 'SESSION',
      scopeId: orgBScopeId,
    });
    expect(res.status).toBe(404);
  });

  it("org A's saved config never appears in org B's reads", async () => {
    const defaults = await getMeetingDefaults(h, orgB.orgId, orgB.owner.accessToken);
    expect(defaults.body['source']).toBe('DEFAULT'); // org B has no saved row
    expect(defaults.body['admissionPolicy']).toBe('WAITING_ROOM'); // not org A's OPEN

    const retention = await getRetention(h, orgB.orgId, orgB.owner.accessToken);
    const chat = (retention.body['items'] as { dataClass: string; source: string }[]).find(
      (i) => i.dataClass === 'CHAT',
    );
    expect(chat?.source).toBe('DEFAULT'); // not org A's ORG value
  });
});
