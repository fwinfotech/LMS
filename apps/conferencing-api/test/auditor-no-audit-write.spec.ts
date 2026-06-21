/**
 * T032 (feature 009 US6) — the read-only auditor can never write on ANY audit
 * surface (SC-009/FR-024). The guarantee is the ABSENCE of a write route: every
 * mutating method on every audit surface is unrouted (404) for the auditor, while
 * the reads (explorer / verify / timeline / pack) are available.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

describe('Auditor has no audit-write surface (T032)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
  });

  afterAll(async () => {
    await h.close();
  });

  it('every mutating method on every audit surface is unrouted for the auditor (404)', async () => {
    const surfaces = [
      `/orgs/${org.orgId}/audit/events`,
      `/orgs/${org.orgId}/audit/verify`,
      `/orgs/${org.orgId}/audit/sessions/x/timeline`,
      `/orgs/${org.orgId}/audit/sessions/x/evidence-pack`,
    ];
    for (const path of surfaces) {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'] as const) {
        const res = await api(h, method, path, { token: auditor.accessToken, body: {} });
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  it('the auditor read surfaces are available (verify is a read; the system finding is a side effect, not a user write)', async () => {
    expect(
      (await api(h, 'GET', `/orgs/${org.orgId}/audit/events`, { token: auditor.accessToken }))
        .status,
    ).toBe(200);
    expect(
      (await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, { token: auditor.accessToken }))
        .status,
    ).toBe(200);
    expect(
      (
        await api(h, 'GET', `/orgs/${org.orgId}/audit/events/export`, {
          token: auditor.accessToken,
        })
      ).status,
    ).toBe(200);
  });
});
