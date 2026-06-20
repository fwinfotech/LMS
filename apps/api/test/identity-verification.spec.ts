/**
 * Feature 029 — CRITICAL PATH invariants (spec FR-001..FR-008). The verified party/witness
 * identity gate over a booted Nest app with the REAL JoinIdentityGateAdapter (media NO-ADMIT
 * gate) + the REAL IdentityVerdictAdapter (host required-step verdict) wired in. The two
 * enforcement seams read the SAME hasVerified check and MUST agree.
 *
 * Invariants proven (named loudly):
 *  - NO-ADMIT-WITHOUT-VERIFIED-IDENTITY: a meeting carrying an IDENTITY_CHECK step refuses a
 *    media credential (403 IDENTITY_REQUIRED + identity_verification.join_denied) until the
 *    subject is VERIFIED; after VERIFIED the retry mints (FR-001).
 *  - DEFAULT-DENY: a PENDING / REJECTED subject is blocked at mint (FR-007).
 *  - NO-REQUIRED-STEP PASS-THROUGH: a meeting WITHOUT an IDENTITY_CHECK step is NOT gated —
 *    existing meetings mint normally (FR-008 backward-compat).
 *  - HOST-SATISFY GATE: a host cannot satisfy IDENTITY_CHECK (403 REQUIRED_STEP_BYPASS_DENIED)
 *    until a subject is VERIFIED; once VERIFIED, satisfy succeeds with source IDENTITY_VERIFIED
 *    (FR-003) — the verdict + the join-gate AGREE.
 *  - IDEMPOTENCY: a duplicate verify for (org, meeting, subject) returns the same row, no 2nd
 *    started event (FR-006).
 *  - DETERMINISTIC MOCK: the MOCK_REJECT challenge → REJECTED; otherwise → VERIFIED (FR-004).
 *  - AUDIT REGISTRATION: started / verified / rejected / join_denied flow through the recorder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { mintMediaToken, admittedParticipant } from './media-helpers.js';
import {
  createIdentityGatedMeeting,
  admittedIdentityParticipant,
  verifyIdentity,
  identityStatus,
  listIdentityVerifications,
} from './identity-verification-helpers.js';

async function satisfyStep(
  h: Harness,
  meetingId: string,
  stepType: string,
  sessionToken: string,
) {
  return api(h, 'POST', `/session/${meetingId}/required-steps/${stepType}/satisfy`, {
    body: { sessionToken },
  });
}

describe('Feature 029 — verified party/witness identity', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('NO-ADMIT-WITHOUT-VERIFIED-IDENTITY: mint is blocked (403 IDENTITY_REQUIRED) until VERIFIED, then mints', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedIdentityParticipant(h, meeting);

    // Blocked before any verification (default-deny — no record).
    const denied = await mintMediaToken(h, sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('IDENTITY_REQUIRED');

    // No media credential minted (no media session for this meeting yet).
    const before = await h.prisma.mediaSession.findFirst({ where: { meetingId: meeting.id } });
    expect(before).toBeNull();

    // identity_verification.join_denied recorded (PII-free).
    const joinDenied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'identity_verification.join_denied',
      targetId: meeting.id,
    });
    expect(joinDenied.length).toBeGreaterThan(0);

    // Run the proofing ceremony → VERIFIED.
    const verified = await verifyIdentity(h, sessionToken, meeting.id);
    expect(verified.status).toBe(200);
    expect(verified.body['status']).toBe('VERIFIED');
    expect(verified.body['method']).toBe('MOCK_AUTO');

    // The retry now mints (NO-ADMIT lifts on VERIFIED).
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('DEFAULT-DENY: a REJECTED subject (deterministic mock MOCK_REJECT) stays blocked at mint', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedIdentityParticipant(h, meeting, 'Rejected Party');

    const rejected = await verifyIdentity(h, sessionToken, meeting.id, 'MOCK_REJECT');
    expect(rejected.status).toBe(200);
    expect(rejected.body['status']).toBe('REJECTED');
    expect(rejected.body['rejectedReason']).toBe('MOCK_REJECT');

    const denied = await mintMediaToken(h, sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('IDENTITY_REQUIRED');
  });

  it('NO-REQUIRED-STEP PASS-THROUGH: a meeting WITHOUT an IDENTITY_CHECK step mints normally (FR-008)', async () => {
    // admittedParticipant creates an OPEN meeting with no required steps — not identity-gated.
    const { sessionToken } = await admittedParticipant(h, org, org.owner.accessToken);
    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
    expect(typeof minted.body['mediaToken']).toBe('string');
  });

  it('HOST-SATISFY GATE: IDENTITY_CHECK satisfy is refused (403) until a subject is VERIFIED, then succeeds with source IDENTITY_VERIFIED', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    // The host session token (the host is admitted directly on an OPEN meeting via hostSession).
    const { hostSession } = await import('./lobby-helpers.js');
    const hostToken = await hostSession(h, meeting);

    // No subject VERIFIED yet ⇒ the verdict is BLOCKED ⇒ satisfy is refused (no bypass).
    const refused = await satisfyStep(h, meeting.id, 'IDENTITY_CHECK', hostToken);
    expect(refused.status).toBe(403);
    expect(refused.body['code']).toBe('REQUIRED_STEP_BYPASS_DENIED');
    const stillPending = await h.prisma.meetingRequiredStep.findFirstOrThrow({
      where: { meetingId: meeting.id, stepType: 'IDENTITY_CHECK' },
    });
    expect(stillPending.status).toBe('PENDING');

    // A party verifies (the SAME table both seams read).
    const partyToken = await admittedIdentityParticipant(h, meeting, 'Verified Witness');
    const verified = await verifyIdentity(h, partyToken, meeting.id);
    expect(verified.body['status']).toBe('VERIFIED');

    // Now the host CAN satisfy IDENTITY_CHECK — the verdict + the join-gate AGREE.
    const satisfied = await satisfyStep(h, meeting.id, 'IDENTITY_CHECK', hostToken);
    expect(satisfied.status).toBe(200);
    expect(satisfied.body['status']).toBe('SATISFIED');
    expect(satisfied.body['satisfactionSource']).toBe('IDENTITY_VERIFIED');
  });

  it('IDEMPOTENCY: a duplicate verify returns the same row, no second started event (FR-006)', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedIdentityParticipant(h, meeting, 'Idempotent Party');

    const first = await verifyIdentity(h, sessionToken, meeting.id);
    expect(first.body['status']).toBe('VERIFIED');
    const second = await verifyIdentity(h, sessionToken, meeting.id);
    expect(second.body['status']).toBe('VERIFIED');
    expect(second.body['id']).toBe(first.body['id']); // SAME row.

    const rows = await h.prisma.identityVerification.findMany({
      where: { meetingId: meeting.id, subjectKey: { startsWith: 'guest:' } },
    });
    expect(rows.length).toBe(1); // exactly one verification row (the @@unique).

    const started = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'identity_verification.started',
      targetId: first.body['id'] as string,
    });
    expect(started.length).toBe(1); // started ONCE (no second on the duplicate verify).
  });

  it('DETERMINISTIC MOCK + AUDIT: verify emits verified/rejected, status is self-readable', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    const token = await admittedIdentityParticipant(h, meeting, 'Audit Party');

    const v = await verifyIdentity(h, token, meeting.id);
    const id = v.body['id'] as string;
    const verifiedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'identity_verification.verified',
      targetId: id,
    });
    expect(verifiedEvents.length).toBe(1);
    // PII-free: the payload carries only ids/status/method (never a document/name).
    const nv = verifiedEvents[0]?.newValue as Record<string, unknown>;
    expect(nv['status']).toBe('VERIFIED');
    expect(nv['method']).toBe('MOCK_AUTO');

    // Self status read.
    const status = await identityStatus(h, token, meeting.id);
    expect(status.status).toBe(200);
    expect(status.body['status']).toBe('VERIFIED');
  });

  it('AUDITOR EVIDENCE: the admin list returns the meeting\'s PII-free verification records (consent:read)', async () => {
    const meeting = await createIdentityGatedMeeting(h, org, org.owner.accessToken);
    const token = await admittedIdentityParticipant(h, meeting, 'Evidence Party');
    await verifyIdentity(h, token, meeting.id);

    const list = await listIdentityVerifications(h, org, meeting.id, org.owner.accessToken);
    expect(list.status).toBe(200);
    const verifications = list.body['verifications'] as Record<string, unknown>[];
    expect(verifications.length).toBe(1);
    expect(verifications[0]?.['status']).toBe('VERIFIED');
    expect(verifications[0]).not.toHaveProperty('subjectAccountId'); // PII-free DTO shape.
  });
});
