/**
 * T096 — SC-013: concurrent finalize + issue + export for the same session converge with
 * zero double-finalize / double-issue / forked-result / duplicate-certificate (the idempotency
 * keys + guarded upserts).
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
  seedSegment,
  endMediaSession,
} from './attendance-helpers.js';

describe('US4/US8 — concurrent finalize/issue/export converge (SC-013)', () => {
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

  it('concurrent issuance for the same session creates exactly one certificate per subject', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    const base = new Date('2026-06-13T10:00:00.000Z');
    const acct = `conc-${Math.random().toString(36).slice(2)}`;
    await seedSegment(h, {
      organizationId: org.orgId,
      mediaSessionId: sessionId,
      meetingId: meeting.id,
      resolvedIdentityKey: `acct:${acct}`,
      accountId: acct,
      startedAt: base,
      endedAt: new Date(base.getTime() + 40 * 60_000),
      closeReason: 'LEAVE',
    });
    await endMediaSession(h, sessionId, new Date(base.getTime() + 60 * 60_000));
    // Finalize first so a record exists.
    await api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`, {
      token: org.owner.accessToken,
      body: {},
    });

    // Fire 4 concurrent issuances.
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`, {
          token: org.owner.accessToken,
          body: {},
        }),
      ),
    );
    for (const r of results) expect(r.status).toBe(200);
    // No duplicate certificates from the race: one identity per (session, subject).
    const certs = await h.prisma.certificate.findMany({
      where: { mediaSessionId: sessionId },
      select: { subjectKey: true },
    });
    const distinctSubjects = new Set(certs.map((c) => c.subjectKey));
    expect(certs.length).toBe(distinctSubjects.size); // no duplicates
    // The total `created` across all concurrent runs equals the certificate count
    // (each subject minted exactly once despite 4 concurrent issuances — convergence).
    const totalCreated = results.reduce(
      (sum, r) => sum + (r.body['created'] as number),
      0,
    );
    expect(totalCreated).toBe(certs.length);
  });

  it('concurrent finalize + export converge (no double-finalize; export stays consistent)', async () => {
    const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
    const sessionId = await mediaSessionIdOf(h, meeting.id);
    await endMediaSession(h, sessionId, new Date());

    const ops = await Promise.all([
      api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`, {
        token: org.owner.accessToken,
        body: {},
      }),
      api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`, {
        token: org.owner.accessToken,
        body: {},
      }),
      api(h, 'GET', `/orgs/${org.orgId}/attendance/export?mediaSessionId=${sessionId}&format=csv`, {
        token: org.owner.accessToken,
      }),
    ]);
    for (const r of ops) expect(r.status).toBe(200);
    // One record per identity (no fork from the concurrent finalizes).
    const records = await h.prisma.attendanceRecord.groupBy({
      by: ['resolvedIdentityKey'],
      where: { mediaSessionId: sessionId },
      _count: true,
    });
    for (const group of records) expect(group._count).toBe(1);
  });
});
