/**
 * Feature 021 — the server-authoritative overdue sweep (Article X). Invariants:
 *   FLAGGED-ONCE     — a past-due, non-terminal request is flagged exactly once (overdueFlaggedAt
 *                      set + one rights_request.overdue SYSTEM audit event); a re-run is a no-op.
 *   NEVER-TERMINAL   — a FULFILLED or REJECTED request is NEVER flagged, even if past due.
 * The sweeper is invoked DIRECTLY (no @Cron wait — the AppModule omits ScheduleModule in test).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RightsRequestOverdueSweeper } from '../src/rights/rights-request-overdue.sweeper.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('Overdue sweeper (feature 021)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: RightsRequestOverdueSweeper;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(RightsRequestOverdueSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  async function createRequest(requestType: 'ACCESS' | 'ERASURE'): Promise<string> {
    const subject = await addMember(h, org, 'HOST', { displayName: 'Sweeper Subject' });
    const res = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests`, {
      token: org.owner.accessToken,
      body: { requestType, subjectType: 'ACCOUNT', subjectAccountId: subject.accountId },
    });
    expect(res.status).toBe(201);
    return res.body['id'] as string;
  }

  async function makePastDue(id: string): Promise<void> {
    await h.prisma.dataPrincipalRightsRequest.update({
      where: { id },
      data: { dueAt: new Date(Date.now() - 86_400_000) },
    });
  }

  it('FLAGGED-ONCE: a past-due RECEIVED request is flagged exactly once; a re-run is a no-op', async () => {
    const id = await createRequest('ACCESS');
    await makePastDue(id);

    const flagged = await sweeper.markOverdueDue();
    expect(flagged).toBeGreaterThanOrEqual(1);

    const request = await h.prisma.dataPrincipalRightsRequest.findUniqueOrThrow({ where: { id } });
    expect(request.overdueFlaggedAt).not.toBeNull();
    // status is unchanged — overdue is a FLAG, not a lifecycle state.
    expect(request.status).toBe('RECEIVED');

    const events1 = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'rights_request.overdue',
      targetId: id,
    });
    expect(events1.length).toBe(1);
    expect(events1[0]?.actorType).toBe('SYSTEM');

    // Re-run: no second flag, no second event.
    await sweeper.markOverdueDue();
    const events2 = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'rights_request.overdue',
      targetId: id,
    });
    expect(events2.length).toBe(1);
  });

  it('NEVER-TERMINAL: a FULFILLED or REJECTED past-due request is never flagged', async () => {
    // FULFILLED.
    const fulfilledId = await createRequest('ACCESS');
    await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${fulfilledId}/verify-identity`, {
      token: org.owner.accessToken,
      body: {},
    });
    await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${fulfilledId}/fulfil`, {
      token: org.owner.accessToken,
      body: {},
    });
    await makePastDue(fulfilledId);

    // REJECTED.
    const rejectedId = await createRequest('ACCESS');
    await api(h, 'POST', `/orgs/${org.orgId}/rights-requests/${rejectedId}/reject`, {
      token: org.owner.accessToken,
      body: { reason: 'withdrawn by principal' },
    });
    await makePastDue(rejectedId);

    await sweeper.markOverdueDue();

    const fulfilled = await h.prisma.dataPrincipalRightsRequest.findUniqueOrThrow({
      where: { id: fulfilledId },
    });
    expect(fulfilled.overdueFlaggedAt).toBeNull();
    const rejected = await h.prisma.dataPrincipalRightsRequest.findUniqueOrThrow({
      where: { id: rejectedId },
    });
    expect(rejected.overdueFlaggedAt).toBeNull();

    for (const id of [fulfilledId, rejectedId]) {
      const events = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'rights_request.overdue',
        targetId: id,
      });
      expect(events.length).toBe(0);
    }
  });
});
