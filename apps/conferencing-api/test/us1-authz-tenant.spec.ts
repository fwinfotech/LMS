/**
 * T021 (US1, SC-001/SC-011/SC-012/FR-028/FR-029): non-finance roles + the read-only
 * Auditor are denied US1 writes (recorded); the Auditor can read; an Owner/Admin without
 * MFA on a billing:manage write → 403 MFA_ENROLLMENT_REQUIRED; a foreign org → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getSeats, getSubscription, putPlan, putSeats } from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

describe('US1 — authorization + tenant isolation (T021)', () => {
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

  it('Host/Assistant/Participant calling a US1 write → 403 PERMISSION_DENIED', async () => {
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      const member = await seedMemberWithSession(h, org.orgId, role);
      const res = await putSeats(h, org.orgId, member.accessToken, 6);
      expect(res.status).toBe(403);
      expect(res.body['code']).toBe('PERMISSION_DENIED');
    }
  });

  it('the read-only Auditor → 403 on writes but 200 on reads', async () => {
    const write = await putPlan(h, org.orgId, auditor.accessToken, 'free');
    expect(write.status).toBe(403);
    expect(write.body['code']).toBe('PERMISSION_DENIED');

    const sub = await getSubscription(h, org.orgId, auditor.accessToken);
    expect(sub.status).toBe(200);
    const seats = await getSeats(h, org.orgId, auditor.accessToken);
    expect(seats.status).toBe(200);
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

  it('a foreign org id on a US1 route → 404 (cross-org invisible)', async () => {
    const other = await createOrgWithOwner(h);
    const res = await getSubscription(h, other.orgId, org.owner.accessToken);
    expect(res.status).toBe(404);
    const write = await putSeats(h, other.orgId, org.owner.accessToken, 6);
    expect(write.status).toBe(404);
  });
});
