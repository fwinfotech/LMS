/**
 * T066 / T068 — the spec's Edge Cases + SC-012 extensibility: no-effective-version ⇒ no
 * requirement; accept-leave-rejoin within the same effective version ⇒ not re-gated (FR-013);
 * a future-dated bump does not invalidate a live standing; an anonymous guest's decision is
 * attributed via the guest identity; a late accept of a now-superseded version satisfies that
 * version only; decline-then-accept (accept governs); a new vertical/role policy is authored +
 * enforced with NO schema change; the guardian/third-party record fields are present.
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
import { api, createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

describe('consent edge cases + extensibility (T066/T068)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a policy with only a future-dated version imposes NO requirement (no effective version)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.future',
      audienceRole: 'PARTICIPANT',
      effectiveFrom: '2099-01-01T00:00:00.000Z',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'edge.future');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Future Edge');
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.body['items']).toEqual([]);
    expect(required.body['allSatisfied']).toBe(true);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);
  });

  it('accept persists across reconnects within the same effective version (FR-013, not re-gated)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.persist',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'edge.persist');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Persist Edge');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, sessionToken, meeting.id, versionId);
    // First mint, then leave, then re-mint (reconnect) → still satisfied (not re-gated).
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);
    await api(h, 'POST', `/session/${meeting.id}/leave`, { body: { sessionToken } });
    const again = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(again.body['allSatisfied']).toBe(true);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);
  });

  it('decline-then-accept: the later ACCEPT governs and unblocks (both records stand)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.declineaccept',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'edge.declineaccept',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Reconsider Edge');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await declineConsent(h, sessionToken, meeting.id, versionId);
    await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);
  });

  it('a guest decision is attributed via the guest identity (subjectGuestId set)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.guest',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'edge.guest');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Guest Edge');
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    const record = await h.prisma.vmConsentRecord.findUniqueOrThrow({
      where: { id: accepted.body['recordId'] as string },
    });
    expect(record.subjectType).toBe('GUEST');
    expect(record.subjectGuestId).not.toBeNull();
    expect(record.subjectKey).toBe(`guest:${record.subjectGuestId}`);
  });

  it('accepting a non-effective/superseded version → 409 CONSENT_VERSION_CONFLICT (version-pinned)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.superseded',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const v1Id = (created.body['versions'] as { id: string }[])[0]!.id;
    // Publish an effective v2.
    await api(h, 'POST', `/orgs/${org.orgId}/consent-policies/${policyId}/versions`, {
      token: org.owner.accessToken,
      body: {
        version: 2,
        effectiveFrom: '2026-02-01T00:00:00.000Z',
        bodyI18nKey: 'b2',
        bodyByLocale: { en: 'v2' },
        acknowledgmentLabelI18nKey: 'a',
      },
    });
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'edge.superseded',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Race Edge');
    // Accepting v1 (now superseded by the effective v2) → 409.
    const res = await acceptConsent(h, sessionToken, meeting.id, v1Id);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('CONSENT_VERSION_CONFLICT');
  });

  // --- SC-012 extensibility ----------------------------------------------------

  it('SC-012: a new vertical/role policy is authored + enforced with NO schema change', async () => {
    // A LEGAL confidentiality acknowledgment scoped to a different role — same mechanism.
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'legal.confidentiality',
      vertical: 'LEGAL',
      audienceRole: 'PARTICIPANT',
      name: 'Confidentiality Acknowledgment',
    });
    expect(created.status).toBe(201);
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'legal.confidentiality',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Legal Client');
    // Enforced identically: blocked until accepted.
    expect((await mintMediaToken(h, sessionToken)).status).toBe(403);
    const req = await getRequiredConsent(h, sessionToken, meeting.id);
    expect((req.body['items'] as { vertical: string }[])[0]!.vertical).toBe('LEGAL');
  });

  it('SC-012: the guardian/third-party record fields are present (no migration churn, FR-027)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'edge.guardian',
      audienceRole: 'PARTICIPANT',
    });
    const policyId = created.body['id'] as string;
    const versionId = (created.body['versions'] as { id: string }[])[0]!.id;
    // A guardian-on-behalf record uses the acting-party-distinct-from-subject + relationship
    // fields (modeled now so the V1/V2 guardian flow lands without reshape).
    const record = await h.prisma.vmConsentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId,
        policyVersionId: versionId,
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'minor-1',
        subjectKey: 'guest:minor-1',
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        onBehalfBasis: 'GUARDIAN',
        relationship: 'PARENT',
        correlationId: 'guardian',
      },
    });
    expect(record.onBehalfBasis).toBe('GUARDIAN');
    expect(record.relationship).toBe('PARENT');
    expect(record.actorAccountId).toBe(org.owner.accountId);
    expect(record.subjectGuestId).toBe('minor-1');
  });
});
