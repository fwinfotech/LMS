/**
 * Feature 021 — an ERASURE rights request, once IDENTITY_VERIFIED and fulfilled, runs
 * the feature-020 erasure orchestrator keyed by the rights-request id. Invariants:
 *   ERASURE-RUNS        — fulfilment pseudonymizes the subject + writes an ErasureExecution
 *                         row keyed by the rights-request id; erasureExecutionId is stored.
 *   IDEMPOTENT-REPLAY   — re-fulfilment re-runs nothing (one ErasureExecution, one FULFILLED
 *                         transition) and returns the same erasureExecutionId.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('Rights ERASURE fulfilment runs the 020 orchestrator (feature 021)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('ERASURE-RUNS + IDEMPOTENT-REPLAY: fulfil pseudonymizes the subject + stores erasureExecutionId, re-fulfil replays', async () => {
    const subject = await addMember(h, org, 'HOST', { displayName: 'Erasure Subject' });
    const originalEmail = subject.email;

    const create = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests`, {
      token: org.owner.accessToken,
      body: {
        requestType: 'ERASURE',
        subjectType: 'ACCOUNT',
        subjectAccountId: subject.accountId,
        reason: 'data principal requested erasure',
      },
    });
    expect(create.status).toBe(201);
    const id = create.body['id'] as string;

    await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/verify-identity`, {
      token: org.owner.accessToken,
      body: {},
    });

    const fulfil = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(fulfil.status).toBe(200);
    expect(fulfil.body['status']).toBe('FULFILLED');
    const erasureExecutionId = fulfil.body['erasureExecutionId'] as string;
    expect(typeof erasureExecutionId).toBe('string');

    // An ErasureExecution row exists keyed by the rights-request id.
    const execution = await h.prisma.erasureExecution.findUniqueOrThrow({
      where: {
        organizationId_requestId: { organizationId: org.orgId, requestId: id },
      },
      include: { items: true },
    });
    expect(execution.id).toBe(erasureExecutionId);
    expect(execution.status).toBe('EXECUTED');

    // The subject account was actually pseudonymized by the 020 executor.
    const account = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: subject.accountId },
    });
    expect(account.erasedAt).not.toBeNull();
    expect(account.email).not.toBe(originalEmail);
    expect(account.displayName).toBe('Erased user');

    // IDEMPOTENT-REPLAY: re-fulfil re-runs nothing.
    const again = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(again.status).toBe(200);
    expect(again.body['erasureExecutionId']).toBe(erasureExecutionId);

    const executionCount = await h.prisma.erasureExecution.count({
      where: { organizationId: org.orgId, requestId: id },
    });
    expect(executionCount).toBe(1);
    const fulfilledTransitions = await h.prisma.dataPrincipalRightsTransition.count({
      where: { requestId: id, toStatus: 'FULFILLED' },
    });
    expect(fulfilledTransitions).toBe(1);
  });
});
