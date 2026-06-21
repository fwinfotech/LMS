/**
 * Feature 023 — US1 CRITICAL INVARIANT: NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN.
 *
 * A subject DECLARED a minor whose OWN first-party ACCEPT exists is STILL required/blocked at
 * getRequired + the join gate until a VERIFIED guardian ceremony exists for that EXACT policy
 * version. Proven loudly:
 *   - INVARIANT: a declared minor + self-ACCEPT ⇒ allSatisfied=false + join 403 CONSENT_REQUIRED.
 *   - UNBLOCK: a VERIFIED guardian ceremony for the effective version ⇒ allSatisfied=true + join mints.
 *   - VERSION-PINNED: a VERIFIED ceremony for a DIFFERENT version does NOT unblock.
 *   - DEFAULT-DENY: a PENDING or REJECTED ceremony keeps the block.
 *   - ADULT-UNAFFECTED: a subject with NO age profile (or an ADULT band) is unaffected.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
  THERAPY_CONSENT_KEY,
} from './consent-helpers.js';
import {
  completeGuardianVerification,
  declareSubjectAge,
  startGuardianVerification,
} from './consent-minor-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

describe('US1 — minor guardian gate (NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Set up a consent-gated meeting + an admitted minor who self-accepts; return ids. */
  async function setupMinorWithSelfAccept(displayName: string): Promise<{
    meetingId: string;
    policyId: string;
    versionId: string;
    sessionToken: string;
    subjectGuestId: string;
  }> {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: `minor.${Date.now()}.${Math.random().toString(36).slice(2)}`,
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const consentKey =
      (created.body['key'] as string | undefined) ??
      // createConsentPolicy returns a detail body that includes the key.
      (created.body['key'] as string);
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, consentKey);
    const sessionToken = await admittedConsentParticipant(h, meeting, displayName);

    // Resolve the version + the minor's first-party ACCEPT.
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const items = required.body['items'] as { requiredVersionId: string }[];
    const versionId = items[0]!.requiredVersionId;
    await acceptConsent(h, sessionToken, meeting.id, versionId);

    // Read the subject's guest id from the accept record (the subjectKey is guest:<id>).
    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { meetingId: meeting.id, policyVersionId: versionId, decision: 'ACCEPT' },
      orderBy: { createdAt: 'desc' },
    });
    const subjectGuestId = record.subjectGuestId;
    if (subjectGuestId === null) throw new Error('expected a guest subject');

    return { meetingId: meeting.id, policyId, versionId, sessionToken, subjectGuestId };
  }

  it('INVARIANT: a declared minor with a SELF-ACCEPT is still BLOCKED (getRequired false + join 403)', async () => {
    const s = await setupMinorWithSelfAccept('Minor No Guardian');
    void THERAPY_CONSENT_KEY;

    // The self-accept alone satisfies the gate FOR AN ADULT — confirm that's the baseline.
    const before = await getRequiredConsent(h, s.sessionToken, s.meetingId);
    expect(before.body['allSatisfied']).toBe(true);

    // Declare the subject a minor — the gate now FORCES the block despite the accept.
    const declared = await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      ageBand: 'AGE_13_17',
    });
    expect(declared.status).toBe(200);
    expect(declared.body['isMinor']).toBe(true);

    const after = await getRequiredConsent(h, s.sessionToken, s.meetingId);
    expect(after.body['allSatisfied']).toBe(false);

    const denied = await mintMediaToken(h, s.sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('CONSENT_REQUIRED');
  });

  it('UNBLOCK: a VERIFIED guardian ceremony for the effective version unblocks the minor', async () => {
    const s = await setupMinorWithSelfAccept('Minor With Guardian');
    await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      ageBand: 'UNDER_13',
    });
    // Still blocked before the ceremony.
    expect((await getRequiredConsent(h, s.sessionToken, s.meetingId)).body['allSatisfied']).toBe(
      false,
    );

    const started = await startGuardianVerification(h, org, org.owner.accessToken, s.policyId, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      guardianActorType: 'SYSTEM',
      guardianRelationship: 'PARENT',
      method: 'MANUAL_ATTESTATION',
    });
    expect(started.status).toBe(201);
    expect(started.body['status']).toBe('PENDING');
    const verificationId = started.body['id'] as string;

    // PENDING keeps the block (default-deny).
    expect((await getRequiredConsent(h, s.sessionToken, s.meetingId)).body['allSatisfied']).toBe(
      false,
    );

    const verified = await completeGuardianVerification(
      h,
      org,
      org.owner.accessToken,
      verificationId,
      'VERIFIED',
    );
    expect(verified.status).toBe(200);
    expect(verified.body['status']).toBe('VERIFIED');

    // Now the minor's join is allowed.
    const after = await getRequiredConsent(h, s.sessionToken, s.meetingId);
    expect(after.body['allSatisfied']).toBe(true);
    const minted = await mintMediaToken(h, s.sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('VERSION-PINNED: a VERIFIED ceremony for a DIFFERENT version does NOT unblock', async () => {
    const s = await setupMinorWithSelfAccept('Minor Wrong Version');
    await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      ageBand: 'AGE_13_17',
    });

    // Seed a VERIFIED verification for a FOREIGN policyVersionId (not the effective one) by
    // creating it directly: the admin start endpoint always pins to the effective version, so
    // forge a different-version verification at the data layer to prove the gate is version-pinned.
    const otherVersion = await h.prisma.consentPolicyVersion.create({
      data: {
        organizationId: org.orgId,
        policyId: s.policyId,
        version: 999,
        effectiveFrom: new Date('2099-01-01T00:00:00.000Z'), // future ⇒ never effective
        bodyI18nKey: 'body.v999',
        acknowledgmentLabelI18nKey: 'ack',
        publishedByAccountId: org.owner.accountId,
      },
    });
    await h.prisma.guardianConsentVerification.create({
      data: {
        organizationId: org.orgId,
        subjectKey: `guest:${s.subjectGuestId}`,
        subjectType: 'GUEST',
        subjectGuestId: s.subjectGuestId,
        policyId: s.policyId,
        policyVersionId: otherVersion.id, // a DIFFERENT version than the effective one
        guardianActorType: 'SYSTEM',
        status: 'VERIFIED',
        verifiedAt: new Date(),
        declaredByAccountId: org.owner.accountId,
        correlationId: 'wrong-version',
      },
    });

    // The effective version is still blocked (the verified ceremony pins to v999, not the effective).
    const after = await getRequiredConsent(h, s.sessionToken, s.meetingId);
    expect(after.body['allSatisfied']).toBe(false);
    expect((await mintMediaToken(h, s.sessionToken)).status).toBe(403);
  });

  it('DEFAULT-DENY: a REJECTED ceremony keeps the block', async () => {
    const s = await setupMinorWithSelfAccept('Minor Rejected Guardian');
    await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      ageBand: 'AGE_13_17',
    });
    const started = await startGuardianVerification(h, org, org.owner.accessToken, s.policyId, {
      subjectType: 'GUEST',
      subjectGuestId: s.subjectGuestId,
      guardianActorType: 'SYSTEM',
    });
    const verificationId = started.body['id'] as string;
    const rejected = await completeGuardianVerification(
      h,
      org,
      org.owner.accessToken,
      verificationId,
      'REJECTED',
    );
    expect(rejected.status).toBe(200);
    expect(rejected.body['status']).toBe('REJECTED');

    const after = await getRequiredConsent(h, s.sessionToken, s.meetingId);
    expect(after.body['allSatisfied']).toBe(false);
    expect((await mintMediaToken(h, s.sessionToken)).status).toBe(403);
  });

  it('ADULT-UNAFFECTED: a subject with NO age profile (and an ADULT-declared one) is unaffected', async () => {
    // No profile ⇒ the self-accept satisfies (the existing adult flow, opt-in enforcement).
    const noProfile = await setupMinorWithSelfAccept('Adult No Profile');
    expect(
      (await getRequiredConsent(h, noProfile.sessionToken, noProfile.meetingId)).body[
        'allSatisfied'
      ],
    ).toBe(true);
    expect((await mintMediaToken(h, noProfile.sessionToken)).status).toBe(201);

    // An explicit ADULT declaration is also non-minor ⇒ unaffected.
    const adult = await setupMinorWithSelfAccept('Adult Declared');
    const declared = await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId: adult.subjectGuestId,
      ageBand: 'ADULT',
    });
    expect(declared.body['isMinor']).toBe(false);
    expect(
      (await getRequiredConsent(h, adult.sessionToken, adult.meetingId)).body['allSatisfied'],
    ).toBe(true);
    expect((await mintMediaToken(h, adult.sessionToken)).status).toBe(201);
  });
});
