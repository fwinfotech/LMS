/**
 * Feature 021 — TENANT-ISOLATED + RBAC. A foreign org cannot see or act on another org's
 * rights request (404, indistinguishable from nonexistent). An Auditor (consent:read) can
 * list/get but cannot mutate the lifecycle (403 PERMISSION_DENIED on fulfil/verify/reject).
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

describe('TENANT-ISOLATED + RBAC: rights requests (feature 021)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let auditorA: TestMember;
  let requestId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    auditorA = await addMember(h, orgA, 'AUDITOR', { displayName: 'Compliance A' });

    const subject = await addMember(h, orgA, 'HOST', { displayName: 'Isolated Subject' });
    const create = await api(h, 'POST', `/orgs/${orgA.orgId}/rights-requests`, {
      token: orgA.owner.accessToken,
      body: { requestType: 'ACCESS', subjectType: 'ACCOUNT', subjectAccountId: subject.accountId },
    });
    expect(create.status).toBe(201);
    requestId = create.body['id'] as string;
  });

  afterAll(async () => {
    await h.close();
  });

  it("orgB cannot GET orgA's request — 404 (indistinguishable from nonexistent)", async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/rights-requests/${requestId}`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('RIGHTS_REQUEST_NOT_FOUND');
  });

  it("orgB cannot fulfil orgA's request — 404", async () => {
    const res = await api(
      h,
      'POST',
      `/orgs/${orgB.orgId}/rights-requests/${requestId}/verify-identity`,
      { token: orgB.owner.accessToken, body: {} },
    );
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('RIGHTS_REQUEST_NOT_FOUND');
  });

  it('an Auditor (consent:read) CAN list the register', async () => {
    const res = await api(h, 'GET', `/orgs/${orgA.orgId}/rights-requests`, {
      token: auditorA.accessToken,
    });
    expect(res.status).toBe(200);
    const items = res.body['items'] as { id: string }[];
    expect(items.some((i) => i.id === requestId)).toBe(true);
  });

  it('an Auditor CANNOT verify/fulfil/reject (consent:manage required) — 403', async () => {
    const verify = await api(
      h,
      'POST',
      `/orgs/${orgA.orgId}/rights-requests/${requestId}/verify-identity`,
      { token: auditorA.accessToken, body: {} },
    );
    expect(verify.status).toBe(403);
    expect(verify.body['code']).toBe('PERMISSION_DENIED');

    const fulfil = await api(
      h,
      'POST',
      `/orgs/${orgA.orgId}/rights-requests/${requestId}/fulfil`,
      { token: auditorA.accessToken, body: {} },
    );
    expect(fulfil.status).toBe(403);

    const reject = await api(
      h,
      'POST',
      `/orgs/${orgA.orgId}/rights-requests/${requestId}/reject`,
      { token: auditorA.accessToken, body: { reason: 'no' } },
    );
    expect(reject.status).toBe(403);
  });
});
