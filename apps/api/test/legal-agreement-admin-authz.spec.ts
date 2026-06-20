/**
 * Feature 026 — admin authz (SC-004). legal:manage is Owner/Admin-only + MFA-gated; an
 * Auditor may GET (read) but is DENIED any author/version/retire/accept (read-only invariant);
 * a Host/Participant is denied entirely. An un-MFA'd Admin invoking legal:manage → 403
 * MFA_ENROLLMENT_REQUIRED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';
import {
  acceptLegalAgreement,
  createLegalAgreement,
  publishLegalVersion,
} from './legal-agreement-helpers.js';

describe('Legal-agreement admin authz (SC-004)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: TestMember;
  let adminMfa: TestMember;
  let adminNoMfa: TestMember;
  let host: TestMember;
  let agreementId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await addMember(h, org, 'AUDITOR', { displayName: 'Compliance' });
    adminMfa = await addMember(h, org, 'ADMIN', {
      displayName: 'MFA Admin',
      seedMfa: true,
    });
    adminNoMfa = await addMember(h, org, 'ADMIN', { displayName: 'Unmfad Admin' });
    host = await addMember(h, org, 'HOST', { displayName: 'Practitioner' });
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'authz.base',
    });
    agreementId = created.body['id'] as string;
  });

  afterAll(async () => {
    await h.close();
  });

  it('INVARIANT: an MFA-enabled Admin holds legal:manage (author + accept succeed)', async () => {
    const author = await createLegalAgreement(h, org, adminMfa.accessToken, {
      key: 'authz.adminmfa',
    });
    expect(author.status).toBe(201);
    const id = author.body['id'] as string;
    const accept = await acceptLegalAgreement(h, org, adminMfa.accessToken, id);
    expect(accept.status).toBe(201);
  });

  it("INVARIANT: an un-MFA'd Admin invoking legal:manage → 403 MFA_ENROLLMENT_REQUIRED", async () => {
    const res = await createLegalAgreement(h, org, adminNoMfa.accessToken, {
      key: 'authz.mfa',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('INVARIANT: a non-Admin (HOST) invoking legal:manage → 403 PERMISSION_DENIED', async () => {
    const res = await createLegalAgreement(h, org, host.accessToken, {
      key: 'authz.host',
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('INVARIANT: a HOST cannot even READ the legal catalog (legal:read is Owner/Admin/Auditor)', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/legal-agreements`, {
      token: host.accessToken,
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('INVARIANT: an Auditor may GET (read) but is DENIED author/version/retire/accept (read-only)', async () => {
    // Auditor read OK.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/legal-agreements`, {
      token: auditor.accessToken,
    });
    expect(list.status).toBe(200);
    const get = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/legal-agreements/${agreementId}`,
      { token: auditor.accessToken },
    );
    expect(get.status).toBe(200);
    const acceptances = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/legal-agreements/${agreementId}/acceptances`,
      { token: auditor.accessToken },
    );
    expect(acceptances.status).toBe(200);

    // Auditor author → denied.
    const author = await createLegalAgreement(h, org, auditor.accessToken, {
      key: 'authz.auditor',
    });
    expect(author.status).toBe(403);
    expect(author.body['code']).toBe('PERMISSION_DENIED');

    // Auditor publish a version → denied.
    const publish = await publishLegalVersion(
      h,
      org,
      auditor.accessToken,
      agreementId,
      { version: 2, effectiveFrom: '2026-03-01T00:00:00.000Z' },
    );
    expect(publish.status).toBe(403);

    // Auditor retire → denied.
    const retire = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/legal-agreements/${agreementId}/retire`,
      { token: auditor.accessToken },
    );
    expect(retire.status).toBe(403);

    // Auditor accept → denied.
    const accept = await acceptLegalAgreement(
      h,
      org,
      auditor.accessToken,
      agreementId,
    );
    expect(accept.status).toBe(403);
  });
});
