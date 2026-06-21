/**
 * T063/T064/T065 — US5: verifiable, idempotent certificates issued only to qualifying
 * attendees (SC-008/SC-009). A certificate for every effective-PRESENT subject and no
 * other; re-run creates zero duplicates + mints no new token; each carries
 * subject/session/criteria/issuedAt + verifyUrl + qrSvg; an override-PRESENT subject is
 * eligible; issuance is audited.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AttendanceService } from '../src/attendance/attendance.service.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  attendanceSessionWithHost,
  endMediaSession,
  mediaSessionIdOf,
  seedSegment,
} from './attendance-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { RecordingMediaServerAdapter, RecordingSessionRealtimeAdapter } from './media-helpers.js';

/**
 * Seed a session with one PRESENT (40m) and one PARTIAL (10m) subject under a 30-min rule,
 * finalize, and return the ids.
 */
async function sessionWithMixedVerdicts(
  h: Harness,
  org: TestOrg,
): Promise<{ sessionId: string; meetingId: string; presentKey: string; partialKey: string }> {
  const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
  const sessionId = await mediaSessionIdOf(h, meeting.id);
  await h.prisma.meeting.update({
    where: { id: meeting.id },
    data: { appliedTemplateConfig: { attendance: { minMinutes: 30 } } },
  });
  const base = new Date('2026-06-13T10:00:00.000Z');
  const presentAcct = `present-${Math.random().toString(36).slice(2)}`;
  const partialAcct = `partial-${Math.random().toString(36).slice(2)}`;
  const presentKey = `acct:${presentAcct}`;
  const partialKey = `acct:${partialAcct}`;
  await seedSegment(h, {
    organizationId: org.orgId,
    mediaSessionId: sessionId,
    meetingId: meeting.id,
    resolvedIdentityKey: presentKey,
    accountId: presentAcct,
    startedAt: base,
    endedAt: new Date(base.getTime() + 40 * 60_000),
    closeReason: 'LEAVE',
  });
  await seedSegment(h, {
    organizationId: org.orgId,
    mediaSessionId: sessionId,
    meetingId: meeting.id,
    resolvedIdentityKey: partialKey,
    accountId: partialAcct,
    startedAt: base,
    endedAt: new Date(base.getTime() + 10 * 60_000),
    closeReason: 'LEAVE',
  });
  await endMediaSession(h, sessionId, new Date(base.getTime() + 60 * 60_000));
  const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
  await h.app.get(AttendanceService).deriveSession(session, { finalize: true });
  return { sessionId, meetingId: meeting.id, presentKey, partialKey };
}

describe('US5 — certificate issuance (SC-008/SC-009)', () => {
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

  it('issues a certificate for the PRESENT subject only, with verify token + QR; audited', async () => {
    const { sessionId, presentKey, partialKey } = await sessionWithMixedVerdicts(h, org);
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(res.status).toBe(200);
    // The host (present, any-presence vs the 30-min rule = PARTIAL actually) — assert the
    // explicit present subject is certified and the partial one is not.
    const items = res.body['items'] as Record<string, unknown>[];
    const presentItem = items.find(
      (i) => (i['subject'] as Record<string, unknown>)['accountId'] === presentKey.slice(5),
    );
    expect(presentItem).toBeDefined();
    expect(presentItem?.['verifyUrl']).toMatch(/^\/verify\/certificates\//);
    expect(presentItem?.['qrSvg']).toContain('<svg');
    const criteria = presentItem?.['criteriaMet'] as Record<string, unknown>;
    expect(criteria['creditedMinutes']).toBe(40);

    // No certificate for the PARTIAL subject.
    const partialCert = await h.prisma.vmCertificate.findFirst({
      where: { mediaSessionId: sessionId, subjectKey: partialKey },
    });
    expect(partialCert).toBeNull();

    const audited = await findAuditEvents(h, {
      action: 'attendance.certificate_issued',
      targetId: sessionId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
  });

  it('SC-008: re-running issuance creates ZERO duplicates, mints no new token', async () => {
    const { sessionId } = await sessionWithMixedVerdicts(h, org);
    const first = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
      { token: org.owner.accessToken, body: {} },
    );
    const createdFirst = first.body['created'] as number;
    expect(createdFirst).toBeGreaterThanOrEqual(1);

    const before = await h.prisma.vmCertificate.count({ where: { mediaSessionId: sessionId } });
    const second = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(second.body['created']).toBe(0); // idempotent — nothing new minted
    const after = await h.prisma.vmCertificate.count({ where: { mediaSessionId: sessionId } });
    expect(after).toBe(before);
    // The re-run omits verifyUrl/qrSvg for pre-existing items.
    const items = second.body['items'] as Record<string, unknown>[];
    for (const item of items) expect(item['verifyUrl']).toBeNull();
  });

  it('SC-008: an override→PRESENT subject becomes eligible on the next issuance', async () => {
    const { sessionId, partialKey } = await sessionWithMixedVerdicts(h, org);
    // First issuance: the partial subject gets nothing.
    await api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`, {
      token: org.owner.accessToken,
      body: {},
    });
    const partialRecord = await h.prisma.vmAttendanceRecord.findFirstOrThrow({
      where: { mediaSessionId: sessionId, resolvedIdentityKey: partialKey },
    });
    // Override the partial subject to PRESENT.
    await api(h, 'POST', `/orgs/${org.orgId}/attendance/${partialRecord.id}/override`, {
      token: org.owner.accessToken,
      body: { verdict: 'PRESENT' },
    });
    // Next issuance certifies them (without duplicating already-certified subjects).
    const res = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(res.body['created']).toBe(1);
    const cert = await h.prisma.vmCertificate.findFirst({
      where: { mediaSessionId: sessionId, subjectKey: partialKey },
    });
    expect(cert).not.toBeNull();
  });
});
