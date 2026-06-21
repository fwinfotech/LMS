/**
 * T044/T045/T046 — US4: educator/admin views + exports attendance as audited CSV/PDF
 * (SC-007/SC-014). The report reflects derived durations/verdicts/flags/score; filters by
 * session/participant/date intersect; CSV + PDF exports are faithful + audited (event +
 * AttendanceExport row); an empty range yields a valid empty artifact; a cross-org viewer
 * sees none; a Host sees only own sessions; an Auditor may export (read).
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
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { RecordingMediaServerAdapter, RecordingSessionRealtimeAdapter } from './media-helpers.js';

async function seedFinalizedSession(
  h: Harness,
  org: TestOrg,
  participantName: string,
): Promise<{ sessionId: string; meetingId: string; participantKey: string }> {
  const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
  const sessionId = await mediaSessionIdOf(h, meeting.id);
  const base = new Date('2026-06-13T10:00:00.000Z');
  const acct = `p-${Math.random().toString(36).slice(2)}`;
  const key = `acct:${acct}`;
  await seedSegment(h, {
    organizationId: org.orgId,
    mediaSessionId: sessionId,
    meetingId: meeting.id,
    resolvedIdentityKey: key,
    accountId: acct,
    startedAt: base,
    endedAt: new Date(base.getTime() + 40 * 60_000),
    closeReason: 'LEAVE',
  });
  await endMediaSession(h, sessionId, new Date(base.getTime() + 60 * 60_000));
  const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
  await h.app.get(AttendanceService).deriveSession(session, { finalize: true });
  void participantName;
  return { sessionId, meetingId: meeting.id, participantKey: key };
}

describe('US4 — report + audited export (SC-007/SC-014)', () => {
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

  it('the report reflects derived durations + verdicts + score, and filters intersect', async () => {
    const { sessionId, meetingId, participantKey } = await seedFinalizedSession(h, org, 'Asha');
    const res = await api(h, 'GET', `/orgs/${org.orgId}/attendance?mediaSessionId=${sessionId}`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const items = res.body['items'] as Record<string, unknown>[];
    const row = items.find(
      (i) => (i['subject'] as Record<string, unknown>)['accountId'] === participantKey.slice(5),
    );
    expect(row).toBeDefined();
    expect(row?.['creditedMinutes']).toBe(40);
    expect(typeof row?.['participationScore']).toBe('number');

    // Filter by participant intersects.
    const byParticipant = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance?meetingId=${meetingId}&participantKey=${participantKey}`,
      { token: org.owner.accessToken },
    );
    expect((byParticipant.body['items'] as unknown[]).length).toBe(1);
  });

  it('SC-007: CSV + PDF exports are faithful, server-produced, and audited (event + row)', async () => {
    const { sessionId } = await seedFinalizedSession(h, org, 'Ravi');

    const csv = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance/export?mediaSessionId=${sessionId}&format=csv`,
      {
        token: org.owner.accessToken,
      },
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.body['raw'] ?? '').toContain('subject_kind'); // header present

    const pdf = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance/export?mediaSessionId=${sessionId}&format=pdf`,
      {
        token: org.owner.accessToken,
      },
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');

    // The export action is audited (event + the AttendanceExport row).
    const events = await findAuditEvents(h, { action: 'attendance.exported', targetId: sessionId });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const rows = await h.prisma.attendanceExport.findMany({
      where: { organizationId: org.orgId, mediaSessionId: sessionId },
    });
    expect(rows.length).toBeGreaterThanOrEqual(2); // csv + pdf
  });

  it('SC-007: an empty date range yields a valid empty CSV (header only, HTTP 200, still audited)', async () => {
    const far = '2099-01-01T00:00:00.000Z';
    const farTo = '2099-12-31T23:59:59.000Z';
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance/export?from=${far}&to=${farTo}&format=csv`,
      { token: org.owner.accessToken },
    );
    expect(res.status).toBe(200);
    const body = (res.body['raw'] as string) ?? '';
    expect(body.startsWith('subject_kind')).toBe(true);
    expect(body.split('\r\n').length).toBe(1); // header only
    const rows = await h.prisma.attendanceExport.findMany({
      where: { organizationId: org.orgId, scope: 'DATE_RANGE', rowCount: 0 },
    });
    expect(rows.length).toBeGreaterThanOrEqual(1); // empty export still audited
  });

  it('an export with no scope → 400 VALIDATION_FAILED', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/attendance/export?format=csv`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(400);
  });

  it('SC-014: an Auditor may view+export (read); a cross-org viewer sees none', async () => {
    const { sessionId } = await seedFinalizedSession(h, org, 'Maya');
    const auditor = await addMember(h, org, 'AUDITOR');
    const auditorView = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance?mediaSessionId=${sessionId}`,
      {
        token: auditor.accessToken,
      },
    );
    expect(auditorView.status).toBe(200);
    const auditorExport = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/attendance/export?mediaSessionId=${sessionId}&format=csv`,
      { token: auditor.accessToken },
    );
    expect(auditorExport.status).toBe(200);

    const otherOrg = await createOrgWithOwner(h);
    const cross = await api(h, 'GET', `/orgs/${org.orgId}/attendance?mediaSessionId=${sessionId}`, {
      token: otherOrg.owner.accessToken,
    });
    expect(cross.status).toBe(404); // foreign :orgId → 404
  });

  it('SC-014: a Host sees only OWN sessions (own-scope filter)', async () => {
    const { sessionId } = await seedFinalizedSession(h, org, 'Owned'); // owner's meeting
    const host = await addMember(h, org, 'HOST');
    const res = await api(h, 'GET', `/orgs/${org.orgId}/attendance?mediaSessionId=${sessionId}`, {
      token: host.accessToken,
    });
    expect(res.status).toBe(200);
    // The host does not own the owner's meeting → no rows.
    expect((res.body['items'] as unknown[]).length).toBe(0);
  });
});
