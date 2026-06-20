/**
 * Feature 026 — TENANT-ISOLATED (SC-005). A foreign :orgId/:id is 404 (indistinguishable
 * from nonexistent). Org B can never list / read / accept / export org A's agreements; org A's
 * acceptance evidence never leaks to org B.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  acceptLegalAgreement,
  createLegalAgreement,
} from './legal-agreement-helpers.js';

describe('Legal-agreement tenant isolation (SC-005)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let agreementAId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    const created = await createLegalAgreement(h, orgA, orgA.owner.accessToken, {
      key: 'iso.dpa',
    });
    agreementAId = created.body['id'] as string;
    await acceptLegalAgreement(h, orgA, orgA.owner.accessToken, agreementAId, {
      signerName: 'A Signer',
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it("INVARIANT: org A's catalog list never contains org B's agreements (and vice versa)", async () => {
    await createLegalAgreement(h, orgB, orgB.owner.accessToken, { key: 'iso.b' });
    const listA = await api(h, 'GET', `/orgs/${orgA.orgId}/legal-agreements`, {
      token: orgA.owner.accessToken,
    });
    const keysA = (listA.body['agreements'] as { key: string }[]).map((a) => a.key);
    expect(keysA).toContain('iso.dpa');
    expect(keysA).not.toContain('iso.b');
  });

  it("INVARIANT: org B GETting org A's agreement by id → 404 LEGAL_AGREEMENT_NOT_FOUND", async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/legal-agreements/${agreementAId}`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('LEGAL_AGREEMENT_NOT_FOUND');
  });

  it("INVARIANT: addressing org A's id under org B's path → 404 (foreign :orgId is denied at the guard)", async () => {
    // org B's owner addressing org A's :orgId path → not a member → 404 (org-scoped guard).
    const res = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/legal-agreements/${agreementAId}`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it("INVARIANT: org B cannot accept org A's agreement → 404", async () => {
    const res = await acceptLegalAgreement(
      h,
      orgB,
      orgB.owner.accessToken,
      agreementAId,
    );
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('LEGAL_AGREEMENT_NOT_FOUND');
  });

  it("INVARIANT: org B cannot list/export org A's acceptance evidence → 404", async () => {
    const list = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/legal-agreements/${agreementAId}/acceptances`,
      { token: orgB.owner.accessToken },
    );
    expect(list.status).toBe(404);

    const csv = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/legal-agreements/${agreementAId}/acceptances/export?format=csv`,
      { token: orgB.owner.accessToken },
    );
    expect(csv.status).toBe(404);
  });
});
