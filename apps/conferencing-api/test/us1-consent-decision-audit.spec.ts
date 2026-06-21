/**
 * T027 — US1-AS5 / SC-010: every accept/decline is written to the audit trail through the
 * shared recorder (consent.accepted / consent.declined, FACTS only — no notice body) and the
 * record is immutable (a change of mind is a NEW row, never an edit).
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
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('US1 — decision audit + immutability (T027, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('accept is hash-chained via the shared recorder, facts only (no body)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, { audienceRole: 'PARTICIPANT' });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken);
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Audited Client');
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (required.body['items'] as { requiredVersionId: string }[])[0]!
      .requiredVersionId;
    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.accepted',
      targetId: accepted.body['recordId'] as string,
    });
    expect(events.length).toBe(1);
    const newValue = events[0]!.newValue as Record<string, unknown>;
    // Facts only: policy/version/subject — never the notice body.
    expect(newValue).toHaveProperty('policyId');
    expect(newValue).toHaveProperty('version');
    expect(newValue).toHaveProperty('subjectKey');
    expect(JSON.stringify(newValue)).not.toContain('Telehealth consent body');
    // Hash-chained (the 009 backbone assigns a sequence + hash).
    expect(events[0]!.sequence).toBeGreaterThan(0);
  });

  it('decline is recorded; a change of mind is a NEW row (immutable, never an edit)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'therapy.audit2',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(
      h,
      org,
      org.owner.accessToken,
      'therapy.audit2',
    );
    const sessionToken = await admittedConsentParticipant(h, meeting, 'Mind-Change Client');
    const required = await getRequiredConsent(h, sessionToken, meeting.id);
    const versionId = (required.body['items'] as { requiredVersionId: string }[])[0]!
      .requiredVersionId;

    const declined = await declineConsent(h, sessionToken, meeting.id, versionId);
    const accepted = await acceptConsent(h, sessionToken, meeting.id, versionId);
    // Two DISTINCT records (append-only — never an edit).
    expect(declined.body['recordId']).not.toBe(accepted.body['recordId']);

    const declineEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'consent.declined',
      targetId: declined.body['recordId'] as string,
    });
    expect(declineEvents.length).toBe(1);
  });
});
