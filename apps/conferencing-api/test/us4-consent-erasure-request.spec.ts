/**
 * T061 — FR-017 / US4-AS5: an erasure request is RECORDED (consent.erasure_requested) and
 * ROUTED to the RETENTION_ERASURE_PORT seam (the safe-default adapter records, executes
 * nothing — no artifact is deleted); the request record (any prior withdrawal/accept) is
 * itself never erased.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
} from './consent-helpers.js';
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

describe('US4 — erasure request (T061, FR-017)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await addMember(h, org, 'AUDITOR', { displayName: 'Compliance' });
  });

  afterAll(async () => {
    await h.close();
  });

  it('records + routes an erasure request to the seam (202); deletes nothing', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'erase.policy',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'erase.policy');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Erasure Subject');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    const acceptRecord = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { id: accepted.body['recordId'] as string },
    });
    const subjectGuestId = acceptRecord.subjectGuestId!;

    const before = await h.prisma.vmConsentRecord.count({ where: { organizationId: org.orgId } });

    const res = await api(h, 'POST', `/orgs/${org.orgId}/consent-erasure-requests`, {
      token: org.owner.accessToken,
      body: {
        subjectType: 'GUEST',
        subjectGuestId,
        reason: 'data principal requested erasure',
      },
    });
    expect(res.status).toBe(202);
    expect(res.body['routedTo']).toBe('retention_erasure_seam');
    expect(typeof res.body['requestId']).toBe('string');

    // The request is RECORDED in the audit trail.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.erasure_requested',
    });
    expect(events.length).toBeGreaterThan(0);

    // NOTHING was deleted — the prior consent records are untouched (append-only; the
    // erasure pseudonymizes mutable PII and RETAINS the consent record as a pseudonymous ref).
    const after = await h.prisma.vmConsentRecord.count({ where: { organizationId: org.orgId } });
    expect(after).toBe(before);
    const stillThere = await h.prisma.vmConsentRecord.findUnique({ where: { id: acceptRecord.id } });
    expect(stillThere).not.toBeNull();

    // Feature 020 — the request now reaches the REAL executor: the guest identity's PII is
    // pseudonymized (the seam used to be a no-op; it now actually erases).
    const erasedGuest = await h.prisma.guestIdentity.findUniqueOrThrow({
      where: { id: subjectGuestId },
    });
    expect(erasedGuest.displayName).toBe('Erased guest');
    expect(erasedGuest.erasedAt).not.toBeNull();
  });

  it('an Auditor cannot record an erasure request (read-only, SC-007)', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/consent-erasure-requests`, {
      token: auditor.accessToken,
      body: { subjectType: 'GUEST', subjectGuestId: '00000000-0000-0000-0000-000000000001' },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });
});
