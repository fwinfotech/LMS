/**
 * Feature 021 — APPEND-ONLY-LEDGER: the data_principal_rights_transition ledger is
 * UPDATE/DELETE-refused at the DB level (the audit_event/consent_record/erasure trigger
 * template). A raw UPDATE or DELETE against a transition row is refused by Postgres. The
 * data_principal_rights_request row is INTENTIONALLY mutable (the status lifecycle) so it
 * is NOT trigger-protected.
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

describe('APPEND-ONLY-LEDGER: rights transition ledger refuses UPDATE/DELETE (feature 021)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a raw UPDATE/DELETE on data_principal_rights_transition is refused by the DB', async () => {
    const subject = await addMember(h, org, 'HOST', { displayName: 'AppendOnly Subject' });
    const create = await api(h, 'POST', `/orgs/${org.orgId}/rights-requests`, {
      token: org.owner.accessToken,
      body: { requestType: 'ACCESS', subjectType: 'ACCOUNT', subjectAccountId: subject.accountId },
    });
    const id = create.body['id'] as string;

    const transition = await h.prisma.dataPrincipalRightsTransition.findFirstOrThrow({
      where: { requestId: id },
    });

    await expect(
      h.prisma.dataPrincipalRightsTransition.update({
        where: { id: transition.id },
        data: { note: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      h.prisma.dataPrincipalRightsTransition.delete({ where: { id: transition.id } }),
    ).rejects.toThrow();

    // The request row itself stays mutable — the lifecycle updates it (proven by a verify flip).
    const verify = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/rights-requests/${id}/verify-identity`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(verify.status).toBe(200);
    expect(verify.body['status']).toBe('IDENTITY_VERIFIED');
  });
});
