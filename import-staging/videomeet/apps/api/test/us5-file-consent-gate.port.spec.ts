/**
 * T053 — CRITICAL PATH (SC-009, US5-AS2/AS4/AS5): with the REAL FileConsentGateAdapter bound
 * (default) — a consent-gated upload-authorize with consent unaccepted is BLOCKED and
 * File.consentGateOutcome = 'BLOCKED'; once accepted, ALLOWED; a no-policy meeting is ALLOWED.
 * The file model is unchanged (010's invariants hold). The uploader is the HOST (010's
 * requireUploader permits HOST/staff only), so the required policy applies to the host
 * (audienceRole null = all).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { authorizeUpload } from './files-helpers.js';
import {
  acceptConsent,
  admittedConsentHost,
  createConsentGatedMeeting,
  createConsentPolicy,
  getRequiredConsent,
} from './consent-helpers.js';
import { createWaitingRoomMeeting, hostSession, beginArrival } from './lobby-helpers.js';

describe('US5 — file consent gate (REAL adapter) (T053, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a consent-gated upload-authorize is BLOCKED when unaccepted; File.consentGateOutcome=BLOCKED', async () => {
    // audienceRole null = all audiences (applies to the host uploader).
    await createConsentPolicy(h, org, org.owner.accessToken, { key: 'file.gate' });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'file.gate');
    const hostToken = await admittedConsentHost(h, meeting);

    const res = await authorizeUpload(h, hostToken, meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('FILE_NOT_PERMITTED');

    const file = await h.prisma.file.findFirst({
      where: { meetingId: meeting.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(file?.consentGateOutcome).toBe('BLOCKED');
  });

  it('once consent is accepted, upload-authorize is ALLOWED (the exchange proceeds)', async () => {
    await createConsentPolicy(h, org, org.owner.accessToken, { key: 'file.ok' });
    const meeting = await createConsentGatedMeeting(h, org, org.owner.accessToken, 'file.ok');
    const hostToken = await admittedConsentHost(h, meeting);
    const req = await getRequiredConsent(h, hostToken, meeting.id);
    const versionId = (req.body['items'] as { requiredVersionId: string }[])[0]!.requiredVersionId;
    await acceptConsent(h, hostToken, meeting.id, versionId);

    const res = await authorizeUpload(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
  });

  it('a no-policy meeting upload-authorize is ALLOWED (safe default, US5-AS4)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const hostToken = await hostSession(h, meeting);
    await beginArrival(h, hostToken);
    const res = await authorizeUpload(h, hostToken, meeting.id);
    expect(res.status).toBe(200);
    const file = await h.prisma.file.findFirst({
      where: { meetingId: meeting.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(file?.consentGateOutcome).toBe('ALLOWED');
  });
});
