/**
 * T036 — CRITICAL PATH (SC-003, US2-AS1..AS5): a v1-accepting subject is BLOCKED once v2 is
 * effective; a fresh v2 ACCEPT unblocks; the accept is version-pinned (distinct policyVersionId);
 * publishing v2 emits consent.version_published and v1's row is byte-unchanged + queryable; a
 * future-dated v3 does NOT invalidate the v2 accept.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
  publishConsentVersion,
} from './consent-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { api } from './helpers.js';
import { mintMediaToken } from './media-helpers.js';

describe('US2 — version bump invalidates stale acceptances (T036, SC-003)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a v1 accept no longer satisfies once v2 is effective; a fresh v2 accept unblocks; version-pinned', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'therapy.bump',
      audienceRole: 'PARTICIPANT',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const policyId = created.body['id'] as string;
    const v1Id = (created.body['versions'] as { id: string; version: number }[])[0]!.id;

    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'therapy.bump');
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Returning Client');

    // Accept v1 → satisfied → mint works.
    await acceptConsent(h, sessionToken, meeting.id, v1Id);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);

    // Publish v2 effective NOW → the v1 accept no longer satisfies (US2-AS1).
    const published = await publishConsentVersion(h, org, org.owner.accessToken, policyId, {
      version: 2,
      effectiveFrom: '2026-02-01T00:00:00.000Z',
    });
    expect(published.status).toBe(201);
    const v2Id = (published.body['versions'] as { id: string; version: number }[]).find(
      (v) => v.version === 2,
    )!.id;

    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.body['allSatisfied']).toBe(false);
    expect((required.body['items'] as { version: number }[])[0]!.version).toBe(2);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(403);

    // Fresh v2 accept unblocks (US2-AS2); the records are version-pinned (US2-AS3).
    const acceptedV2 = await acceptConsent(h, sessionToken, meeting.id, v2Id);
    expect(acceptedV2.body['allSatisfied']).toBe(true);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);

    const records = await h.prisma.vmConsentRecord.findMany({
      where: { policyId, decision: 'ACCEPT', subjectKey: { startsWith: 'guest:' } },
      orderBy: { createdAt: 'asc' },
    });
    const pinnedVersions = new Set(records.map((r) => r.policyVersionId));
    expect(pinnedVersions.has(v1Id)).toBe(true);
    expect(pinnedVersions.has(v2Id)).toBe(true);

    // consent.version_published recorded for the supersession (US2-AS4).
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.version_published',
      targetId: policyId,
    });
    expect(events.some((e) => (e.newValue as Record<string, unknown>)['version'] === 2)).toBe(true);

    // v1's row is byte-unchanged + still queryable (prior versions retained, US2-AS4).
    const v1 = await h.prisma.consentPolicyVersion.findUniqueOrThrow({ where: { id: v1Id } });
    expect(v1.version).toBe(1);
    expect(v1.bodyI18nKey).toBe('consent.therapy.telehealth.body');
  });

  it('a future-dated v3 does NOT invalidate the v2 accept until it becomes effective (US2-AS5)', async () => {
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'therapy.future',
      audienceRole: 'PARTICIPANT',
      version: 1,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const policyId = created.body['id'] as string;
    await publishConsentVersion(h, org, org.owner.accessToken, policyId, {
      version: 2,
      effectiveFrom: '2026-02-01T00:00:00.000Z',
    });
    const detail = await api(h, 'GET', `/orgs/${org.orgId}/consent-policies/${policyId}`, {
      token: org.owner.accessToken,
    });
    const v2Id = (detail.body['versions'] as { id: string; version: number }[]).find(
      (v) => v.version === 2,
    )!.id;

    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'therapy.future',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Future Client');
    await acceptConsent(h, sessionToken, meeting.id, v2Id);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);

    // Publish a FUTURE-dated v3 → it is not effective yet → the v2 accept still satisfies.
    await publishConsentVersion(h, org, org.owner.accessToken, policyId, {
      version: 3,
      effectiveFrom: '2099-01-01T00:00:00.000Z',
    });
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    expect(required.body['allSatisfied']).toBe(true);
    expect((required.body['items'] as { version: number }[])[0]!.version).toBe(2);
    expect((await mintMediaToken(h, sessionToken)).status).toBe(201);
  });
});
