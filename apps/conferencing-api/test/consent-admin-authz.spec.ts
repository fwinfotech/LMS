/**
 * T037 — SC-007 / FR-002: consent:manage is Owner/Admin-only + MFA-gated; an Auditor may GET
 * (read) but is DENIED any author/version/retire (read-only invariant); monotonicity +
 * initial-version-1 conflicts return 409 CONSENT_VERSION_CONFLICT; the version body is never
 * editable (no PATCH/PUT surface — additive-only).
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

describe('Consent admin authz (T037, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: TestMember;
  let adminNoMfa: TestMember;
  let host: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await addMember(h, org, 'AUDITOR', { displayName: 'Compliance' });
    adminNoMfa = await addMember(h, org, 'ADMIN', { displayName: 'Unmfad Admin' });
    host = await addMember(h, org, 'HOST', { displayName: 'Practitioner' });
  });

  afterAll(async () => {
    await h.close();
  });

  it("an un-MFA'd Admin invoking consent:manage → 403 MFA_ENROLLMENT_REQUIRED", async () => {
    const res = await createConsentPolicy(h, org, adminNoMfa.accessToken, { key: 'authz.mfa' });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('a non-Admin (HOST) invoking consent:manage → 403 PERMISSION_DENIED', async () => {
    const res = await createConsentPolicy(h, org, host.accessToken, { key: 'authz.host' });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('an Auditor may GET (read) but is DENIED author/version/retire (read-only, SC-007)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'authz.auditor',
    });
    const policyId = created.body['id'] as string;

    // Auditor read OK.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/consent-policies`, {
      token: auditor.accessToken,
    });
    expect(list.status).toBe(200);
    const get = await api(h, 'GET', `/orgs/${org.orgId}/consent-policies/${policyId}`, {
      token: auditor.accessToken,
    });
    expect(get.status).toBe(200);

    // Auditor author → denied.
    const author = await createConsentPolicy(h, org, auditor.accessToken, {
      key: 'authz.auditor2',
    });
    expect(author.status).toBe(403);
    expect(author.body['code']).toBe('PERMISSION_DENIED');

    // Auditor publish a version → denied.
    const publish = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/consent-policies/${policyId}/versions`,
      {
        token: auditor.accessToken,
        body: {
          version: 2,
          effectiveFrom: '2026-03-01T00:00:00.000Z',
          bodyI18nKey: 'b',
          bodyByLocale: { en: 'x' },
          acknowledgmentLabelI18nKey: 'a',
        },
      },
    );
    expect(publish.status).toBe(403);

    // Auditor retire → denied.
    const retire = await api(h, 'POST', `/orgs/${org.orgId}/consent-policies/${policyId}/retire`, {
      token: auditor.accessToken,
    });
    expect(retire.status).toBe(403);
  });

  it('an initial version != 1 → 409 CONSENT_VERSION_CONFLICT', async () => {
    const res = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'authz.v2init',
      version: 2,
    });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('CONSENT_VERSION_CONFLICT');
  });

  it('a non-monotonic version publish → 409 CONSENT_VERSION_CONFLICT', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, { key: 'authz.mono' });
    const policyId = created.body['id'] as string;
    // Publish v1 again (not strictly greater than the existing v1).
    const res = await api(h, 'POST', `/orgs/${org.orgId}/consent-policies/${policyId}/versions`, {
      token: org.owner.accessToken,
      body: {
        version: 1,
        effectiveFrom: '2026-03-01T00:00:00.000Z',
        bodyI18nKey: 'b',
        bodyByLocale: { en: 'x' },
        acknowledgmentLabelI18nKey: 'a',
      },
    });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('CONSENT_VERSION_CONFLICT');
  });

  it('a duplicate key → 409 CONSENT_VERSION_CONFLICT (idempotent guard)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, { key: 'authz.dup' });
    const again = await createConsentPolicy(h, org, org.owner.accessToken, { key: 'authz.dup' });
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('CONSENT_VERSION_CONFLICT');
  });

  it('there is NO mutating surface over a published version body (additive-only, FR-002)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'authz.noedit',
    });
    const policyId = created.body['id'] as string;
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;
    // No PATCH/PUT route exists for a version → 404 (route not found).
    const patch = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/consent-policies/${policyId}/versions/${versionId}`,
      { token: org.owner.accessToken, body: { bodyI18nKey: 'tampered' } },
    );
    expect(patch.status).toBe(404);
  });
});
