/**
 * T070/T071 — US6: public certificate verification + revocation (SC-009/SC-010/SC-014). A
 * genuine token → valid + ONLY non-sensitive details; unknown/forged → NOT_VALID_UNKNOWN
 * (always 200); an unauthenticated caller can verify; revoke → NOT_VALID_REVOKED thereafter
 * while the issuance record persists; revocation is attributed + audited; an already-revoked
 * revoke is a no-op; non-permitted/cross-tenant revoke → 403/404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  RecordingSessionRealtimeAdapter,
  RecordingMediaServerAdapter,
} from './media-helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import {
  attendanceSessionWithHost,
  mediaSessionIdOf,
  seedSegment,
  endMediaSession,
} from './attendance-helpers.js';

async function issueOneCert(
  h: Harness,
  org: TestOrg,
): Promise<{ certificateId: string; rawToken: string; sessionId: string }> {
  const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
  const sessionId = await mediaSessionIdOf(h, meeting.id);
  const base = new Date('2026-06-13T10:00:00.000Z');
  const acctId = `cert-${Math.random().toString(36).slice(2)}`;
  const key = `acct:${acctId}`;
  await seedSegment(h, {
    organizationId: org.orgId,
    mediaSessionId: sessionId,
    meetingId: meeting.id,
    resolvedIdentityKey: key,
    accountId: acctId,
    startedAt: base,
    endedAt: new Date(base.getTime() + 40 * 60_000),
    closeReason: 'LEAVE',
  });
  await endMediaSession(h, sessionId, new Date(base.getTime() + 60 * 60_000));
  const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
  await h.app.get(AttendanceService).deriveSession(session, { finalize: true });
  const res = await api(
    h,
    'POST',
    `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
    { token: org.owner.accessToken, body: {} },
  );
  const item = (res.body['items'] as Record<string, unknown>[]).find(
    (i) =>
      i['verifyUrl'] !== null &&
      (i['subject'] as Record<string, unknown>)['accountId'] === acctId,
  )!;
  const verifyUrl = item['verifyUrl'] as string;
  const rawToken = verifyUrl.split('/').pop() as string;
  return { certificateId: item['certificateId'] as string, rawToken, sessionId };
}

describe('US6 — public verify + revoke (SC-009/SC-010/SC-014)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useClass: RecordingSessionRealtimeAdapter },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('SC-009: a genuine token verifies VALID with only non-sensitive details (no auth)', async () => {
    const { rawToken } = await issueOneCert(h, org);
    // NO token → unauthenticated public call.
    const res = await api(h, 'GET', `/verify/certificates/${rawToken}`);
    expect(res.status).toBe(200);
    expect(res.body['valid']).toBe(true);
    expect(res.body['status']).toBe('VALID');
    expect(res.body['subjectDisplayName']).toBeDefined();
    expect(res.body['session']).toBeDefined();
    expect(res.body['criteriaMet']).toBeDefined();
    // Data-minimization: no org id, no token hash, no other certs.
    expect(res.body['organizationId']).toBeUndefined();
    expect(res.body['verifyTokenHash']).toBeUndefined();
  });

  it('SC-009: an unknown/forged token verifies NOT_VALID_UNKNOWN (always 200)', async () => {
    const forged = Buffer.alloc(32, 9).toString('base64url');
    const res = await api(h, 'GET', `/verify/certificates/${forged}`);
    expect(res.status).toBe(200);
    expect(res.body['valid']).toBe(false);
    expect(res.body['status']).toBe('NOT_VALID_UNKNOWN');
    expect(res.body['subjectDisplayName']).toBeUndefined();
  });

  it('a malformed token → 400 VALIDATION_FAILED', async () => {
    const res = await api(h, 'GET', `/verify/certificates/!!short!!`);
    expect(res.status).toBe(400);
  });

  it('SC-010: revoke → verifies NOT_VALID_REVOKED; issuance persists; audited; idempotent', async () => {
    const { certificateId, rawToken, sessionId } = await issueOneCert(h, org);
    const rev = await api(h, 'POST', `/orgs/${org.orgId}/certificates/${certificateId}/revoke`, {
      token: org.owner.accessToken,
      body: { reason: 'issued in error' },
    });
    expect(rev.status).toBe(200);
    expect(rev.body['status']).toBe('REVOKED');

    const verify = await api(h, 'GET', `/verify/certificates/${rawToken}`);
    expect(verify.status).toBe(200);
    expect(verify.body['status']).toBe('NOT_VALID_REVOKED');
    expect(verify.body['valid']).toBe(false);

    // The issuance record persists (issued-then-revoked).
    const cert = await h.prisma.certificate.findUniqueOrThrow({ where: { id: certificateId } });
    expect(cert.issuedAt).toBeDefined();
    expect(cert.revokedByAccountId).toBe(org.owner.accountId);

    const audited = await findAuditEvents(h, {
      action: 'attendance.certificate_revoked',
      targetId: sessionId,
    });
    expect(audited.length).toBe(1);

    // Idempotent: a second revoke returns the same body, no second event.
    const again = await api(h, 'POST', `/orgs/${org.orgId}/certificates/${certificateId}/revoke`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(again.status).toBe(200);
    expect(again.body['status']).toBe('REVOKED');
    const auditedAgain = await findAuditEvents(h, {
      action: 'attendance.certificate_revoked',
      targetId: sessionId,
    });
    expect(auditedAgain.length).toBe(1); // still only one event
  });

  it('SC-014: an auditor cannot revoke (403); a cross-tenant revoke → 404', async () => {
    const { certificateId } = await issueOneCert(h, org);
    const auditor = await addMember(h, org, 'AUDITOR');
    const resAuditor = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/certificates/${certificateId}/revoke`,
      { token: auditor.accessToken, body: {} },
    );
    expect(resAuditor.status).toBe(403);

    const otherOrg = await createOrgWithOwner(h);
    const resCross = await api(
      h,
      'POST',
      `/orgs/${otherOrg.orgId}/certificates/${certificateId}/revoke`,
      { token: otherOrg.owner.accessToken, body: {} },
    );
    expect(resCross.status).toBe(404);
  });
});
