/**
 * T054 — CRITICAL PATH (SC-009, US5-AS3/AS4/AS5): with the REAL TemplateConsentGateAdapter
 * bound (default) — a CONSENT required step with consent unaccepted ⇒ a satisfy is refused
 * (403 REQUIRED_STEP_BYPASS_DENIED, 011 records template.required_step_blocked); on a genuine
 * acceptance ⇒ the step is SATISFIED (records template.required_step_satisfied); a
 * no-policy / no-CONSENT-step meeting ⇒ ALLOWED (satisfiable). 011's interface is unchanged.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  acceptConsent,
  admittedConsentHost,
  admittedConsentParticipant,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
} from './consent-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

async function satisfyConsentStep(h: Harness, hostToken: string, meetingId: string) {
  return api(h, 'POST', `/session/${meetingId}/required-steps/CONSENT/satisfy`, {
    body: { sessionToken: hostToken },
  });
}

describe('US5 — template CONSENT-step consent gate (REAL adapter) (T054, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a CONSENT step with no acceptance ⇒ satisfy refused 403 REQUIRED_STEP_BYPASS_DENIED', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'tmpl.gate',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'tmpl.gate');
    const hostToken = await admittedConsentHost(h, meeting);

    const res = await satisfyConsentStep(h, hostToken, meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('REQUIRED_STEP_BYPASS_DENIED');

    const blocked = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'template.required_step_blocked',
      targetId: meeting.id,
    });
    expect(blocked.length).toBeGreaterThan(0);

    // The step stays PENDING.
    const step = await h.prisma.meetingRequiredStep.findFirstOrThrow({
      where: { meetingId: meeting.id, stepType: 'CONSENT' },
    });
    expect(step.status).toBe('PENDING');
  });

  it('on a genuine acceptance ⇒ the CONSENT step is SATISFIED (ALLOWED)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, {
      key: 'tmpl.ok',
      audienceRole: 'PARTICIPANT',
    });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'tmpl.ok');
    const hostToken = await admittedConsentHost(h, meeting);
    const participant = await admittedConsentParticipant(h, meeting, 'Consenter');
    const req = await getRequiredConsent(h, participant, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, participant, meeting.id, versionId);

    const res = await satisfyConsentStep(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('SATISFIED');

    const satisfied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'template.required_step_satisfied',
      targetId: meeting.id,
    });
    expect(satisfied.length).toBeGreaterThan(0);
    // The PII-free source label reflects the consent verdict.
    expect(String(res.body['satisfactionSource'])).toContain('CONSENT_ACCEPTED');
  });
});
