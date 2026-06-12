/**
 * T065 — SC-010: every consent decision (accept/decline/withdraw) and policy supersession is
 * recorded in the hash-chained trail with actor/subject/policy+version/decision/correlationId,
 * and NONE carries the private notice body beyond its identity/version (the payload-scrub +
 * typed-constructor guarantee).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { CONSENT_ACTIONS } from '@repo/shared';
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

const NOTICE_BODY = 'SECRET-NOTICE-BODY-must-never-appear';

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
    const accepted = await findAuditEvents(h, { organizationId: org.orgId, action: 'consent.accepted' });
    const nv = accepted[0]!.newValue as Record<string, unknown>;
    expect(nv).toHaveProperty('policyId');
    expect(nv).toHaveProperty('version');
    expect(nv).toHaveProperty('subjectKey');
  });
});
