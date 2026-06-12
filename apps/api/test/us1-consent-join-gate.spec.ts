/**
 * T025 — CRITICAL PATH (SC-001, US1-AS1/AS4): the server-authoritative JOIN gate. A
 * required-consent meeting denies an admitted-but-unaccepted identity a media credential
 * (403 CONSENT_REQUIRED + consent.join_denied, no credential minted); after ACCEPT the retry
 * mints; a no-policy meeting mints normally (the safe default — consent not required).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { admittedParticipant, mintMediaToken } from './media-helpers.js';
import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
  THERAPY_CONSENT_KEY,
} from './consent-helpers.js';

describe('US1 — consent JOIN gate (T025, SC-001)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('an admitted-but-unaccepted identity is DENIED a media credential (403 CONSENT_REQUIRED)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedConsentParticipant(h, meeting);

    const denied = await mintMediaToken(h, sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('CONSENT_REQUIRED');

    // No media credential minted (no participant row CONNECTING for this identity).
    const session = await h.prisma.mediaSession.findFirst({
      where: { meetingId: meeting.id },
    });
    expect(session).toBeNull();

    // consent.join_denied recorded.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.join_denied',
      targetId: meeting.id,
    });
    expect(events.length).toBeGreaterThan(0);

    // After ACCEPT the retry mints a token (US1-AS1 positive, SC-001).
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.body['allSatisfied']).toBe(false);
    const items = required.body['items'] as { requiredVersionId: string }[];
    expect(items.length).toBe(1);
    const accepted = await acceptConsent(
      h,
      sessionToken,
      meeting.id,
      items[0]!.requiredVersionId,
    );
    expect(accepted.status).toBe(200);
    expect(accepted.body['allSatisfied']).toBe(true);

    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('a meeting with NO required consent policy mints normally (US1-AS4, safe default)', async () => {
    // admittedParticipant creates an OPEN meeting with no consent policy / no CONSENT step.
    const { sessionToken } = await admittedParticipant(h, org, org.owner.accessToken);
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('a consent-gated meeting whose policy key does not match any ACTIVE policy is NOT gated', async () => {
    // The meeting links to a key with no authored policy ⇒ the safe default (no requirement).
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'unmatched.consent.key',
    );
    void THERAPY_CONSENT_KEY;
    const sessionToken = await admittedConsentParticipant(h, meeting, 'No Policy Client');
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
  });
});
