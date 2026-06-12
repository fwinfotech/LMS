/**
 * T057/T058/T059 — US8: fill 011's ATTENDANCE/CERTIFICATE required-step seam with the REAL
 * engine (SC-011/SC-013). Before finalize the verdict port returns BLOCKED and 011's gate
 * blocks the satisfy; after finalize (+ issuance) the step satisfies with the REAL source
 * ('ATTENDANCE_FINALIZED' / 'CERTIFICATES_ISSUED'). 011's declaration/gating/record are
 * unchanged; finalize is idempotent (concurrent converges).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  RecordingSessionRealtimeAdapter,
  RecordingMediaServerAdapter,
} from './media-helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  attendanceSessionWithHost,
  mediaSessionIdOf,
  seedRequiredStep,
  endMediaSession,
} from './attendance-helpers.js';

async function satisfy(
  h: Harness,
  meetingId: string,
  stepType: string,
  token: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return api(h, 'POST', `/session/${meetingId}/required-steps/${stepType}/satisfy`, {
    body: { sessionToken: token },
  });
}

describe('US8 — 011 attendance/certificate seam filled by the real engine (SC-011/013)', () => {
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

  it('SC-011: ATTENDANCE step is BLOCKED before finalize, SATISFIED (real source) after', async () => {
    const { meeting, hostToken } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    await seedRequiredStep(h, {
      organizationId: org.orgId,
      meetingId: meeting.id,
      stepType: 'ATTENDANCE',
    });

    // BEFORE finalize: the gate blocks the satisfy (verdict BLOCKED) — 011's gate still holds.
    const before = await satisfy(h, meeting.id, 'ATTENDANCE', hostToken);
    expect(before.status).toBe(403);
    expect(before.body['code']).toBe('REQUIRED_STEP_BYPASS_DENIED');
    const stillPending = await h.prisma.meetingRequiredStep.findFirstOrThrow({
      where: { meetingId: meeting.id, stepType: 'ATTENDANCE' },
    });
    expect(stillPending.status).toBe('PENDING');

    // Finalize the session attendance (admin endpoint).
    await endMediaSession(h, sessionId, new Date());
    const fin = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(fin.status).toBe(200);
    expect(fin.body['recordCount']).toBeGreaterThanOrEqual(1);

    // AFTER finalize: the step satisfies with the REAL engine source.
    const after = await satisfy(h, meeting.id, 'ATTENDANCE', hostToken);
    expect(after.status).toBe(200);
    expect(after.body['status']).toBe('SATISFIED');
    expect(after.body['satisfactionSource']).toBe('ATTENDANCE_FINALIZED');
  });

  it('SC-011: CERTIFICATE step satisfies with CERTIFICATES_ISSUED after finalize+issuance', async () => {
    const { meeting, hostToken } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    await seedRequiredStep(h, {
      organizationId: org.orgId,
      meetingId: meeting.id,
      stepType: 'CERTIFICATE',
    });
    await endMediaSession(h, sessionId, new Date());

    // Finalize WITH issuance — the host is present (any presence → PRESENT default rule).
    const fin = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`,
      { token: org.owner.accessToken, body: { issueCertificates: true } },
    );
    expect(fin.status).toBe(200);

    const after = await satisfy(h, meeting.id, 'CERTIFICATE', hostToken);
    expect(after.status).toBe(200);
    expect(after.body['satisfactionSource']).toBe('CERTIFICATES_ISSUED');
  });

  it('SC-011 no-reshape: 011 MeetingRequiredStep row shape + gate are unchanged', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    await seedRequiredStep(h, {
      organizationId: org.orgId,
      meetingId: meeting.id,
      stepType: 'ATTENDANCE',
    });
    // 011 owns the row; this feature wrote nothing to it directly before satisfy.
    const row = await h.prisma.meetingRequiredStep.findFirstOrThrow({
      where: { meetingId: meeting.id, stepType: 'ATTENDANCE' },
    });
    expect(row.status).toBe('PENDING');
    expect(row.satisfiedAt).toBeNull();
    expect(row.satisfactionSource).toBeNull();
  });

  it('SC-013: repeated finalize converges (idempotent — record set stable, no double-finalize)', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    await endMediaSession(h, sessionId, new Date());

    const f1 = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    const f2 = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(f1.status).toBe(200);
    expect(f2.status).toBe(200);
    expect(f2.body['recordCount']).toBe(f1.body['recordCount']);
    const count = await h.prisma.attendanceRecord.count({ where: { mediaSessionId: sessionId } });
    expect(count).toBe(f1.body['recordCount']);
  });
});
