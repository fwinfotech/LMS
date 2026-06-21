/**
 * T059 — SC-008 / US4-AS1/AS2/AS4: WITHDRAW creates an immutable record, RETAINS the prior
 * ACCEPT, and invalidates going forward (a subsequent join requiring that policy is blocked
 * until a fresh accept); the withdrawal is recorded (consent.withdrawn); the Admin-on-behalf
 * path records actor != subject + onBehalfBasis.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
  withdrawConsent,
} from './consent-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

describe('US4 — withdrawal (T059, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('WITHDRAW is immutable, retains the prior ACCEPT, and invalidates future joins', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'wd.policy',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'wd.policy');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Withdrawer');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;

    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);

    const withdrawn = await withdrawConsent(h, sessionToken, meeting.id, policyId);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body['decision']).toBe('WITHDRAW');

    // The prior ACCEPT row is RETAINED (not erased).
    const acceptRow = await h.prisma.vmConsentRecord.findUnique({
      where: { id: accepted.body['recordId'] as string },
    });
    expect(acceptRow).not.toBeNull();
    expect(acceptRow!.decision).toBe('ACCEPT');

    // Future joins are blocked until a fresh accept (US4-AS2).
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.body['allSatisfied']).toBe(false);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(403);

    // A fresh accept unblocks again.
    await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);

    // consent.withdrawn recorded (US4-AS4).
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.withdrawn',
      targetId: withdrawn.body['recordId'] as string,
    });
    expect(events.length).toBe(1);
  });

  it('Admin-on-behalf withdrawal records actor != subject + onBehalfBasis', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'wd.onbehalf',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'wd.onbehalf');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Data Principal');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, sessionToken, meeting.id, versionId);

    // Resolve the guest id from the seeded record.
    const acceptRecord = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { policyId, decision: 'ACCEPT' },
    });
    const subjectGuestId = acceptRecord.subjectGuestId!;

    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/consent-policies/${policyId}/withdrawals`,
      {
        token: org.owner.accessToken,
        body: {
          subjectType: 'GUEST',
          subjectGuestId,
          onBehalfBasis: 'VERIFIED_DATA_PRINCIPAL_REQUEST',
        },
      },
    );
    expect(res.status).toBe(200);
    const record = await h.prisma.vmConsentRecord.findUniqueOrThrow({
      where: { id: res.body['recordId'] as string },
    });
    // The actor (the Admin account) is distinct from the subject (the guest principal).
    expect(record.actorType).toBe('ACCOUNT');
    expect(record.actorAccountId).toBe(org.owner.accountId);
    expect(record.subjectGuestId).toBe(subjectGuestId);
    expect(record.onBehalfBasis).toBe('VERIFIED_DATA_PRINCIPAL_REQUEST');
  });
});
