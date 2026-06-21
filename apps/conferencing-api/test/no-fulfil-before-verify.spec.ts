/**
 * Feature 021 — the NO-FULFIL-BEFORE-VERIFY safety invariant (DPDP s.13 — a right is
 * acted on only once the principal's identity is established). Fulfilling a request that
 * is still RECEIVED (identity NOT verified):
 *   - returns 409 RIGHTS_REQUEST_NOT_VERIFIED,
 *   - makes NO erasure call (no ErasureExecution row is created for the request id),
 *   - writes NO FULFILLED transition and leaves the request status RECEIVED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

describe('NO-FULFIL-BEFORE-VERIFY (feature 021)', () => {
  let h: Harness;
  let org: TestOrg;
  let subject: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    subject = await addMember(h, org, 'HOST', { displayName: 'Unverified Subject' });
  });

  afterAll(async () => {
    await h.close();
  });

  it('fulfil on a RECEIVED request → 409, no erasure, no FULFILLED transition', async () => {
    // An ERASURE request (so a leaked fulfilment WOULD trigger the erasure executor).
    const create = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests`, {
      token: org.owner.accessToken,
      body: {
        requestType: 'ERASURE',
        subjectType: 'ACCOUNT',
        subjectAccountId: subject.accountId,
      },
    });
    expect(create.status).toBe(201);
    const id = create.body['id'] as string;
    expect(create.body['status']).toBe('RECEIVED');

    // Fulfil WITHOUT verifying identity → 409 RIGHTS_REQUEST_NOT_VERIFIED.
    const fulfil = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(fulfil.status).toBe(409);
    expect(fulfil.body['code']).toBe('RIGHTS_REQUEST_NOT_VERIFIED');

    // NO erasure call happened — no ErasureExecution keyed by this request id.
    const erasure = await h.prisma.erasureExecution.findUnique({
      where: {
        organizationId_requestId: { organizationId: org.orgId, requestId: id },
      },
    });
    expect(erasure).toBeNull();

    // The subject account was NOT erased.
    const account = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: subject.accountId },
    });
    expect(account.erasedAt).toBeNull();
    expect(account.displayName).toBe('Unverified Subject');

    // NO FULFILLED transition; status is still RECEIVED with only the RECEIVED transition.
    const fulfilledTransitions = await h.prisma.dataPrincipalRightsTransition.count({
      where: { requestId: id, toStatus: 'FULFILLED' },
    });
    expect(fulfilledTransitions).toBe(0);
    const request = await h.prisma.dataPrincipalRightsRequest.findUniqueOrThrow({
      where: { id },
    });
    expect(request.status).toBe('RECEIVED');
    expect(request.erasureExecutionId).toBeNull();

    // NO rights_request.fulfilled audit event.
    const fulfilledEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'rights_request.fulfilled',
      targetId: id,
    });
    expect(fulfilledEvents.length).toBe(0);
  });
});
