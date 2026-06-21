/**
 * T062 (SC-011/FR-028): authorization is default-deny + the Auditor is read-only on EVERY
 * billing surface. Across every write route a Host/Assistant/Participant → 403; the Auditor
 * → 403 on writes but 200 on reads; an Owner/Admin without MFA on a billing:manage write →
 * 403 MFA_ENROLLMENT_REQUIRED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  deleteSeatGrant,
  getAddOns,
  getEntitlements,
  getInvoices,
  getSeats,
  getSubscription,
  postSeatGrant,
  putAddOn,
  putPlan,
  putSeats,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

describe('billing authorization matrix (T062, SC-011)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
  });

  afterAll(async () => {
    await h.close();
  });

  const writes = (token: string) => [
    () => putPlan(h, org.orgId, token, 'free'),
    () => putSeats(h, org.orgId, token, 6),
    () =>
      postSeatGrant(h, org.orgId, token, {
        seats: 1,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    () => deleteSeatGrant(h, org.orgId, token, 'some-grant-id'),
    () => putAddOn(h, org.orgId, token, 'compliance_pack', 'ENABLED'),
  ];

  it('every write → 403 PERMISSION_DENIED for Host/Assistant/Participant', async () => {
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      const member = await seedMemberWithSession(h, org.orgId, role);
      for (const write of writes(member.accessToken)) {
        const res = await write();
        expect(res.status).toBe(403);
        expect(res.body['code']).toBe('PERMISSION_DENIED');
      }
    }
  });

  it('every write → 403 for the read-only Auditor; every read → 200', async () => {
    for (const write of writes(auditor.accessToken)) {
      const res = await write();
      expect(res.status).toBe(403);
    }
    const reads = [
      () => getSubscription(h, org.orgId, auditor.accessToken),
      () => getSeats(h, org.orgId, auditor.accessToken),
      () => getAddOns(h, org.orgId, auditor.accessToken),
      () => getInvoices(h, org.orgId, auditor.accessToken),
      () => getEntitlements(h, org.orgId, auditor.accessToken),
    ];
    for (const read of reads) {
      const res = await read();
      expect(res.status).toBe(200);
    }
  });

  it('an Owner without MFA on a billing:manage write → 403 MFA_ENROLLMENT_REQUIRED', async () => {
    // billing:manage is Owner-only; an Owner without MFA hits the privileged MFA gate.
    const ownerNoMfa = await seedMemberWithSession(h, org.orgId, 'OWNER', {
      mfaEnabled: false,
    });
    const res = await putSeats(h, org.orgId, ownerNoMfa.accessToken, 6);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });
});
