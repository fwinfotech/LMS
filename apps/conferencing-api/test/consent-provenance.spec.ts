/**
 * Feature 023 — US4 (acknowledgment provenance, FR-008): an accept persists presentedLocale +
 * acknowledgmentText + acknowledgmentMethod onto the IMMUTABLE ConsentRecord; the acceptances
 * evidence view surfaces presentedLocale + acknowledgmentMethod (the raw acknowledgmentText is
 * retained on the record but NOT surfaced and NEVER copied into an audit payload); a legacy
 * accept with no provenance shows null (backward compatible).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
} from './consent-helpers.js';
import { acceptConsentWithProvenance } from './consent-minor-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

const ACK_TEXT = 'I-AGREE-PROVENANCE-SECRET-must-never-appear-in-audit';

describe('consent acknowledgment provenance (feature 023, FR-008)', () => {
  let h: Harness;
  let org: TestOrg;
  let policyId: string;
  let consentKey: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    const created = await createConsentPolicy(h, org, org.owner.accessToken, {
      key: `prov.${Date.now()}`,
      audienceRole: 'PARTICIPANT',
    });
    policyId = created.body['id'] as string;
    consentKey = created.body['key'] as string;
  });

  afterAll(async () => {
    await h.close();
  });

  it('persists provenance onto the record + surfaces locale/method in evidence; no PII in audit', async () => {
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, consentKey);
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Provenance Client');
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (required.body['items'] as { requiredVersionId: string }[])[0]!
      .requiredVersionId;

    const accepted = await acceptConsentWithProvenance(h, sessionToken, meeting.id, versionId, {
      presentedLocale: 'hi',
      acknowledgmentText: ACK_TEXT,
      acknowledgmentMethod: 'CHECKBOX',
    });
    expect(accepted.status).toBe(200);

    // Persisted on the immutable record.
    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { meetingId: meeting.id, policyVersionId: versionId, decision: 'ACCEPT' },
      orderBy: { createdAt: 'desc' },
    });
    expect(record.presentedLocale).toBe('hi');
    expect(record.acknowledgmentText).toBe(ACK_TEXT);
    expect(record.acknowledgmentMethod).toBe('CHECKBOX');

    // Surfaced in the acceptances evidence view (locale + method; NOT the raw text).
    const list = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances`,
      {
        token: org.owner.accessToken,
      },
    );
    expect(list.status).toBe(200);
    const items = list.body['items'] as Record<string, unknown>[];
    const item = items.find((i) => i['recordId'] === record.id);
    expect(item).toBeDefined();
    expect(item!['presentedLocale']).toBe('hi');
    expect(item!['acknowledgmentMethod']).toBe('CHECKBOX');
    // The raw acknowledgment text is NOT surfaced in evidence.
    expect(JSON.stringify(item)).not.toContain(ACK_TEXT);

    // The CSV export surfaces locale + method but NEVER the raw text.
    const csv = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances/export?format=csv`,
      { token: org.owner.accessToken },
    );
    expect(csv.status).toBe(200);
    // A CSV (non-JSON) body is exposed as { raw: '<csv text>' } by the test api() helper.
    const csvText =
      typeof csv.body['raw'] === 'string' ? csv.body['raw'] : JSON.stringify(csv.body);
    expect(csvText).toContain('presentedLocale');
    expect(csvText).toContain('acknowledgmentMethod');
    expect(csvText).not.toContain(ACK_TEXT);

    // The consent.accepted audit event NEVER carries the acknowledgment text.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.accepted',
    });
    expect(events.length).toBeGreaterThan(0);
    for (const ev of events) {
      expect(JSON.stringify(ev.newValue ?? {})).not.toContain(ACK_TEXT);
      expect(JSON.stringify(ev.oldValue ?? {})).not.toContain(ACK_TEXT);
    }
  });

  it('a legacy accept with NO provenance shows null (backward compatible)', async () => {
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, consentKey);
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Legacy Client');
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (required.body['items'] as { requiredVersionId: string }[])[0]!
      .requiredVersionId;

    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    expect(accepted.status).toBe(200);

    const record = await h.prisma.vmConsentRecord.findFirstOrThrow({
      where: { meetingId: meeting.id, policyVersionId: versionId, decision: 'ACCEPT' },
      orderBy: { createdAt: 'desc' },
    });
    expect(record.presentedLocale).toBeNull();
    expect(record.acknowledgmentText).toBeNull();
    expect(record.acknowledgmentMethod).toBeNull();

    const list = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/consent-policies/${policyId}/acceptances`,
      {
        token: org.owner.accessToken,
      },
    );
    const items = list.body['items'] as Record<string, unknown>[];
    const item = items.find((i) => i['recordId'] === record.id);
    expect(item).toBeDefined();
    expect(item!['presentedLocale']).toBeNull();
    expect(item!['acknowledgmentMethod']).toBeNull();
  });
});
