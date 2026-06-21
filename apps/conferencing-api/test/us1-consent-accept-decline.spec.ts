/**
 * T026 — US1-AS1/AS2/AS3/AS4: ACCEPT creates an immutable record naming the subject + exact
 * policyVersionId + timestamp and flips allSatisfied; DECLINE leaves allSatisfied:false and
 * the join BLOCKED/held; a prior-decliner who ACCEPTs is no longer blocked; GET /required is
 * {items:[],allSatisfied:true} for a no-policy meeting.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  declineConsent,
  getRequiredConsent,
} from './consent-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { admittedParticipant, mintMediaToken } from './media-helpers.js';

describe('US1 — accept / decline (T026)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function gatedMeetingWithParticipant(displayName: string) {
    await createConsentPolicy(h, org, org.owner.accessToken, { audienceRole: 'PARTICIPANT' });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedConsentParticipant(h, meeting, displayName);
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const items = required.body['items'] as { requiredVersionId: string; policyId: string }[];
    return {
      meeting,
      sessionToken,
      versionId: items[0]!.requiredVersionId,
      policyId: items[0]!.policyId,
    };
  }

  it('ACCEPT creates an immutable record naming subject + exact version + timestamp (US1-AS1)', async () => {
    const { meeting, sessionToken, versionId } = await gatedMeetingWithParticipant('Accept Client');
    const res = await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect(res.status).toBe(200);
    expect(res.body['decision']).toBe('ACCEPT');
    expect(res.body['allSatisfied']).toBe(true);

    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { id: res.body['recordId'] as string },
    });
    expect(record.policyVersionId).toBe(versionId);
    expect(record.decision).toBe('ACCEPT');
    expect(record.subjectKey.startsWith('guest:')).toBe(true);
    expect(record.createdAt).toBeInstanceOf(Date);
  });

  it('DECLINE leaves allSatisfied:false and the join stays BLOCKED/held (US1-AS2)', async () => {
    const { meeting, sessionToken, versionId } =
      await gatedMeetingWithParticipant('Decline Client');
    const res = await declineConsent(h, sessionToken, meeting.id, versionId);
    expect(res.status).toBe(200);
    expect(res.body['decision']).toBe('DECLINE');
    expect(res.body['allSatisfied']).toBe(false);

    const denied = await mintMediaToken(h, sessionToken);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('CONSENT_REQUIRED');

    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { id: res.body['recordId'] as string },
    });
    expect(record.decision).toBe('DECLINE');
  });

  it('a prior-decliner who then ACCEPTs gets a fresh ACCEPT and is no longer blocked (US1-AS3)', async () => {
    const { meeting, sessionToken, versionId } =
      await gatedMeetingWithParticipant('Reconsider Client');
    await declineConsent(h, sessionToken, meeting.id, versionId);
    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect(accepted.body['allSatisfied']).toBe(true);

    // Both records stand (append-only); the later ACCEPT governs.
    const records = await h.prisma.vmConsentRecord.findMany({
      where: { policyVersionId: versionId, subjectKey: { startsWith: 'guest:' } },
      orderBy: { createdAt: 'asc' },
    });
    const decisions = records.map((r) => r.decision);
    expect(decisions).toContain('DECLINE');
    expect(decisions).toContain('ACCEPT');

    const minted = await mintMediaToken(h, sessionToken);
    expect(minted.status).toBe(201);
  });

  it('GET /required returns {items:[],allSatisfied:true} for a no-policy meeting (US1-AS4)', async () => {
    const { sessionToken, meeting } = await admittedParticipant(h, org, org.owner.accessToken);
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.status).toBe(200);
    expect(required.body['items']).toEqual([]);
    expect(required.body['allSatisfied']).toBe(true);
  });
});
