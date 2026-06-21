/**
 * T044 — CRITICAL PATH (SC-006, US3-AS1/AS3): an Auditor views/exports a policy's records
 * showing subject + exact version + decision + timestamp + actor (self-describing); the
 * session evidence pack now includes the session's consent decisions in its `consent` seam;
 * the CSV/JSON export round-trips.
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
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

describe('US3 — consent evidence (T044, SC-006)', () => {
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

  it('an Auditor views acceptances showing subject + exact version + decision + timestamp + actor', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'evidence.policy',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'evidence.policy',
    );

    const accepter = await admittedConsentParticipant(h, meeting, 'Accepter');
    const decliner = await admittedConsentParticipant(h, meeting, 'Decliner');
    const aReq = await getRequiredConsent(h, accepter, meeting.id);
    const versionId = (aReq.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, accepter, meeting.id, versionId);
    const dReq = await getRequiredConsent(h, decliner, meeting.id);
    const dVersionId = (dReq.body['items'] as { requiredVersionId: string }[])[0]!
      .requiredVersionId;
    await declineConsent(h, decliner, meeting.id, dVersionId);

    const view = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances`,
      { token: auditor.accessToken },
    );
    expect(view.status).toBe(200);
    const items = view.body['items'] as Array<Record<string, unknown>>;
    expect(items.length).toBe(2);
    for (const item of items) {
      expect(item).toHaveProperty('version');
      expect(item).toHaveProperty('decision');
      expect(item).toHaveProperty('createdAt');
      expect((item['subject'] as Record<string, unknown>)['type']).toBe('GUEST');
      expect((item['actor'] as Record<string, unknown>)['type']).toBe('GUEST');
    }
    const decisions = items.map((i) => i['decision']);
    expect(decisions).toContain('ACCEPT');
    expect(decisions).toContain('DECLINE');
  });

  it('the JSON + CSV exports round-trip (self-describing artifact)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'evidence.export',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'evidence.export',
    );
    const subject = await admittedConsentParticipant(h, meeting, 'Exporter');
    const req = await getRequiredConsent(h, subject, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, subject, meeting.id, versionId);

    const json = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances/export?format=json`,
      { token: auditor.accessToken },
    );
    expect(json.status).toBe(200);
    expect((json.body['items'] as unknown[]).length).toBe(1);

    const csv = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances/export?format=csv`,
      { token: auditor.accessToken },
    );
    expect(csv.status).toBe(200);
    const text = (csv.body['raw'] as string) ?? '';
    expect(text).toContain('recordId,policyKey,version,decision');
    expect(text).toContain('ACCEPT');
  });

  it('the session evidence pack populates the consent seam (US3-AS3)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'evidence.pack',
      audienceRole: 'PARTICIPANT',
    });
    void created;
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'evidence.pack');
    const subject = await admittedConsentParticipant(h, meeting, 'Pack Client');
    const req = await getRequiredConsent(h, subject, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, subject, meeting.id, versionId);
    // Mint a media token → creates the MediaSession (sessionRef the pack keys by).
    const minted = await mintMediaToken(h, subject);
    expect(minted.status).toBe(201);
    const sessionRef = minted.body['mediaSessionId'] as string;

    const pack = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/sessions/${sessionRef}/evidence-pack`,
      { token: auditor.accessToken },
    );
    expect(pack.status).toBe(200);
    const consent = pack.body['consent'] as Array<Record<string, unknown>>;
    expect(consent.length).toBeGreaterThanOrEqual(1);
    expect(consent[0]).toHaveProperty('consentRef');
    expect(consent[0]!['outcome']).toBe('ACCEPT');
    expect(consent[0]).toHaveProperty('createdAt');
  });
});
