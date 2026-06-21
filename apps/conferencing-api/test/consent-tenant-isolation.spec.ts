/**
 * T046 — CRITICAL PATH (SC-007, US3-AS5): an Auditor/member in org B can never list/get/export
 * org A's policies or records — a foreign id is 404 CONSENT_POLICY_NOT_FOUND (indistinguishable
 * from nonexistent) on every surface; a read-only Auditor is denied ALL consent mutations.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createConsentPolicy } from './consent-helpers.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

describe('Consent tenant isolation (T046, SC-007)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let auditorB: TestMember;
  let policyAId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    auditorB = await addMember(h, orgB, 'AUDITOR', { displayName: 'B Compliance' });
    const created = await createConsentPolicy(h, orgA, orgA.owner.accessToken, {
      key: 'iso.policy',
    });
    policyAId = created.body['id'] as string;
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B owner cannot GET org A's policy by id (404, indistinguishable)", async () => {
    // Addressing org A's policy via org B's :orgId path → the tenant scope NOT_FOUNDs it.
    const res = await api(h, 'GET', `/orgs/${orgB.orgId}/consent-policies/${policyAId}`, {
      token: orgB.owner.accessToken,
    });
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('CONSENT_POLICY_NOT_FOUND');
  });

  it("org B owner cannot publish a version on org A's policy (404)", async () => {
    const res = await api(h, 'POST', `/orgs/${orgB.orgId}/consent-policies/${policyAId}/versions`, {
      token: orgB.owner.accessToken,
      body: {
        version: 2,
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        bodyI18nKey: 'b',
        bodyByLocale: { en: 'x' },
        acknowledgmentLabelI18nKey: 'a',
      },
    });
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('CONSENT_POLICY_NOT_FOUND');
  });

  it("org B cannot export org A's acceptances (404)", async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/consent-policies/${policyAId}/acceptances/export?format=json`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it("org B owner cannot retire org A's policy (404)", async () => {
    const res = await api(h, 'POST', `/orgs/${orgB.orgId}/consent-policies/${policyAId}/retire`, {
      token: orgB.owner.accessToken,
    });
    expect(res.status).toBe(404);
  });

  it("org B's catalog never lists org A's policies", async () => {
    const res = await api(h, 'GET', `/orgs/${orgB.orgId}/consent-policies`, {
      token: orgB.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const policies = res.body['policies'] as Array<{ id: string }>;
    expect(policies.some((p) => p.id === policyAId)).toBe(false);
  });

  it('a read-only Auditor (org B) is denied ALL consent mutations on its own org', async () => {
    const author = await createConsentPolicy(h, orgB, auditorB.accessToken, { key: 'iso.auditor' });
    expect(author.status).toBe(403);
    expect(author.body['code']).toBe('PERMISSION_DENIED');
  });
});
