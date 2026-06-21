/**
 * Feature 021 (US1/US2) — the data-principal rights lifecycle: RECEIVED →
 * IDENTITY_VERIFIED → FULFILLED, proven per request type (ACCESS / CORRECTION /
 * WITHDRAWAL; ERASURE has its own erasure-fulfilment spec). Invariants:
 *   LIFECYCLE-ORDERED  — each request walks RECEIVED → IDENTITY_VERIFIED → FULFILLED.
 *   APPEND-ONLY-LEDGER — every transition is captured once; the ledger reconstructs the walk.
 *   AUDITED            — a PII-free rights_request.* event is written at each step.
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

describe('US1/US2 — rights-request lifecycle (feature 021)', () => {
  let h: Harness;
  let org: TestOrg;
  let subject: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    subject = await addMember(h, org, 'HOST', { displayName: 'Rights Subject' });
  });

  afterAll(async () => {
    await h.close();
  });

  async function createRequest(requestType: 'ACCESS' | 'CORRECTION' | 'WITHDRAWAL') {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests`, {
      token: org.owner.accessToken,
      body: {
        requestType,
        subjectType: 'ACCOUNT',
        subjectAccountId: subject.accountId,
        subjectContactHint: 'r***@members.test',
        reason: 'data principal exercised a right',
      },
    });
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('RECEIVED');
    expect(res.body['subjectKey']).toBe(`acct:${subject.accountId}`);
    // dueAt is SLA days into the future (default 30).
    expect(typeof res.body['dueAt']).toBe('string');
    return res.body['id'] as string;
  }

  it.each(['ACCESS', 'CORRECTION', 'WITHDRAWAL'] as const)(
    'LIFECYCLE-ORDERED + AUDITED: a %s request walks RECEIVED → IDENTITY_VERIFIED → FULFILLED',
    async (requestType) => {
      const id = await createRequest(requestType);

      // RECEIVED audited (PII-free).
      const received = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'rights_request.received',
        targetId: id,
      });
      expect(received.length).toBe(1);
      const receivedPayload = JSON.stringify(received[0]?.newValue);
      expect(receivedPayload).not.toContain('Rights Subject');
      expect(receivedPayload).not.toContain('@members.test');

      // verify identity → IDENTITY_VERIFIED.
      const verify = await api(
        h,
        'POST',
        `/orgs/${org.orgId}/rights-requests/${id}/verify-identity`,
        { token: org.owner.accessToken, body: {} },
      );
      expect(verify.status).toBe(200);
      expect(verify.body['status']).toBe('IDENTITY_VERIFIED');
      expect(verify.body['identityVerificationMethod']).toBe('MOCK_AUTO');

      // fulfil → FULFILLED.
      const fulfil = await api(
        h,
        'POST',
        `/orgs/${org.orgId}/rights-requests/${id}/fulfil`,
        { token: org.owner.accessToken, body: {} },
      );
      expect(fulfil.status).toBe(200);
      expect(fulfil.body['status']).toBe('FULFILLED');
      expect(fulfil.body['fulfilledAt']).not.toBeNull();
      // A non-erasure right records NO erasure execution.
      expect(fulfil.body['erasureExecutionId']).toBeNull();

      // APPEND-ONLY-LEDGER: three transitions reconstruct the walk.
      const transitions = fulfil.body['transitions'] as {
        fromStatus: string | null;
        toStatus: string;
      }[];
      expect(transitions.map((t) => t.toStatus)).toEqual([
        'RECEIVED',
        'IDENTITY_VERIFIED',
        'FULFILLED',
      ]);
      expect(transitions[0]?.fromStatus).toBeNull();

      // The DB ledger agrees.
      const ledger = await h.prisma.dataPrincipalRightsTransition.findMany({
        where: { requestId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(ledger.length).toBe(3);

      // fulfilled audited.
      const fulfilled = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'rights_request.fulfilled',
        targetId: id,
      });
      expect(fulfilled.length).toBe(1);
    },
  );

  it('IDEMPOTENT: re-fulfilling a FULFILLED request is a no-op (one FULFILLED transition)', async () => {
    const id = await createRequest('ACCESS');
    await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/verify-identity`, {
      token: org.owner.accessToken,
      body: {},
    });
    const first = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(first.status).toBe(200);
    const again = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(again.status).toBe(200);
    expect(again.body['status']).toBe('FULFILLED');

    const fulfilledTransitions = await h.prisma.dataPrincipalRightsTransition.count({
      where: { requestId: id, toStatus: 'FULFILLED' },
    });
    expect(fulfilledTransitions).toBe(1);
  });

  it('a non-terminal request can be REJECTED with a PII-free reason', async () => {
    const id = await createRequest('CORRECTION');
    const reject = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${id}/reject`, {
      token: org.owner.accessToken,
      body: { reason: 'duplicate of an earlier request' },
    });
    expect(reject.status).toBe(200);
    expect(reject.body['status']).toBe('REJECTED');
    expect(reject.body['rejectionReason']).toBe('duplicate of an earlier request');

    const rejected = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'rights_request.rejected',
      targetId: id,
    });
    expect(rejected.length).toBe(1);
  });
});
