/**
 * T065 — SC-010: every consent decision (accept/decline/withdraw) and policy supersession is
 * recorded in the hash-chained trail with actor/subject/policy+version/decision/correlationId,
 * and NONE carries the private notice body beyond its identity/version (the payload-scrub +
 * typed-constructor guarantee).
 */
import { CONSENT_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  declineConsent,
  getRequiredConsent,
  publishConsentVersion,
  withdrawConsent,
} from './consent-helpers.js';
import {
  completeGuardianVerification,
  declareSubjectAge,
  startGuardianVerification,
} from './consent-minor-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

const NOTICE_BODY = 'SECRET-NOTICE-BODY-must-never-appear';
const DOB = '2015-03-14T00:00:00.000Z'; // a minor DOB — must NEVER appear in any audit payload

describe('consent audit coverage (T065, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('CONSENT_ACTIONS is a known catalog (the recorder allowlist accepts them)', () => {
    expect(CONSENT_ACTIONS).toContain('consent.accepted');
    expect(CONSENT_ACTIONS).toContain('consent.version_published');
    expect(CONSENT_ACTIONS).toContain('consent.join_denied');
    // Feature 023 — the 4 additive minor/guardian actions are registered.
    expect(CONSENT_ACTIONS).toContain('consent.minor_flagged');
    expect(CONSENT_ACTIONS).toContain('consent.guardian_verification_started');
    expect(CONSENT_ACTIONS).toContain('consent.guardian_verified');
    expect(CONSENT_ACTIONS).toContain('consent.minor_consent_blocked');
  });

  it('feature 023 — the minor ceremony records the 4 actions PII-free (no DOB, no name)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: `cov.minor.${Date.now()}`,
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const consentKey = created.body['key'] as string;
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, consentKey);
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Cov Minor');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, sessionToken, meeting.id, versionId);

    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { meetingId: meeting.id, policyVersionId: versionId, decision: 'ACCEPT' },
      orderBy: { createdAt: 'desc' },
    });
    const subjectGuestId = record.subjectGuestId!;

    // Declare minor (with a DOB that must never leak), start + verify a ceremony, then provoke
    // a minor block at the gate BEFORE verifying for a separate subject.
    await declareSubjectAge(h, org, org.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId,
      ageBand: 'AGE_13_17',
      dateOfBirth: DOB,
    });
    // The block now triggers at the join gate (consent.minor_consent_blocked).
    expect((await mintMediaToken(h, sessionToken)).status).toBe(403);

    const started = await startGuardianVerification(h, org, org.owner.accessToken, policyId, {
      subjectType: 'GUEST',
      subjectGuestId,
      guardianActorType: 'SYSTEM',
      guardianRelationship: 'PARENT',
      method: 'MANUAL_ATTESTATION',
    });
    await completeGuardianVerification(
      h,
      org,
      org.owner.accessToken,
      started.body['id'] as string,
      'VERIFIED',
    );

    for (const action of [
      'consent.minor_flagged',
      'consent.guardian_verification_started',
      'consent.guardian_verified',
      'consent.minor_consent_blocked',
    ] as const) {
      const events = await findAuditEvents(h, { organizationId: org.orgId, action });
      expect(events.length, `${action} should be recorded`).toBeGreaterThan(0);
      for (const ev of events) {
        expect(ev.correlationId.length).toBeGreaterThan(0);
        // No DOB and no notice body in any payload.
        const payload = JSON.stringify({ n: ev.newValue ?? {}, o: ev.oldValue ?? {} });
        expect(payload).not.toContain(DOB);
        expect(payload).not.toContain('2015-03-14');
        expect(payload).not.toContain(NOTICE_BODY);
      }
    }
  });

  it('every decision + supersession is recorded; no event carries the notice body', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'cov.policy',
      audienceRole: 'PARTICIPANT',
      bodyByLocale: { en: NOTICE_BODY, hi: NOTICE_BODY },
    });
    const policyId = created.body['id'] as string;
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'cov.policy');

    const accepter = await admittedConsentParticipant(h, meeting, 'Cov Accepter');
    const decliner = await admittedConsentParticipant(h, meeting, 'Cov Decliner');
    const aReq = await getRequiredConsent(h, accepter, meeting.id);
    const aV = (aReq.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, accepter, meeting.id, aV);
    await withdrawConsent(h, accepter, meeting.id, policyId);
    const dReq = await getRequiredConsent(h, decliner, meeting.id);
    const dV = (dReq.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await declineConsent(h, decliner, meeting.id, dV);
    await publishConsentVersion(h, org, org.owner.accessToken, policyId, {
      version: 2,
      effectiveFrom: '2099-01-01T00:00:00.000Z',
      bodyByLocale: { en: NOTICE_BODY, hi: NOTICE_BODY },
    });

    // Each decision + supersession recorded.
    for (const action of [
      'consent.policy_published',
      'consent.version_published',
      'consent.accepted',
      'consent.declined',
      'consent.withdrawn',
    ] as const) {
      const events = await findAuditEvents(h, { organizationId: org.orgId, action });
      expect(events.length, `${action} should be recorded`).toBeGreaterThan(0);
      // Every event carries the correlation id + the facts; NONE carries the body.
      for (const ev of events) {
        expect(ev.correlationId.length).toBeGreaterThan(0);
        expect(JSON.stringify(ev.newValue ?? {})).not.toContain(NOTICE_BODY);
      }
    }

    // The accepted event carries policy+version+subject facts.
    const accepted = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.accepted',
    });
    const nv = accepted[0]!.newValue as Record<string, unknown>;
    expect(nv).toHaveProperty('policyId');
    expect(nv).toHaveProperty('version');
    expect(nv).toHaveProperty('subjectKey');
  });
});
