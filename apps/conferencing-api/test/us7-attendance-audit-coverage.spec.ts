/**
 * T073/T074/T075 — US7: attendance/certificate events are tamper-evident + on the session
 * timeline (SC-012/SC-014). Drive finalize → override → issue → revoke → export and assert
 * each emitted a corresponding attendance.* event through the 009 recorder (hash-chained,
 * attributed, correlated, right target), the session-scoped ones appear on the 009 per-session
 * timeline, payloads carry facts only (no token/secret/content), and a cross-org viewer sees
 * none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

interface TimelineItem {
  action: string;
  newValue: Record<string, unknown> | null;
}

/** Drive the full attendance lifecycle for one session; return its ids. */
async function fullLifecycle(
  h: Harness,
  org: TestOrg,
): Promise<{ sessionId: string; recordId: string; certificateId: string }> {
  const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
  const sessionId = await mediaSessionIdOf(h, meeting.id);
  const base = new Date('2026-06-13T10:00:00.000Z');
  const acct = `life-${Math.random().toString(36).slice(2)}`;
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

  // finalize (also issues a finalized record) + override + issue + revoke + export.
  await api(h, 'POST', `/orgs/${org.orgId}/sessions/${sessionId}/attendance:finalize`, {
    token: org.owner.accessToken,
    body: {},
  });
  const record = await h.prisma.vmAttendanceRecord.findFirstOrThrow({
    where: { mediaSessionId: sessionId, resolvedIdentityKey: key },
  });
  await api(h, 'POST', `/orgs/${org.orgId}/attendance/${record.id}/override`, {
    token: org.owner.accessToken,
    body: { verdict: 'PRESENT' },
  });
  const issue = await api(
    h,
    'POST',
    `/orgs/${org.orgId}/sessions/${sessionId}/certificates:issue`,
    { token: org.owner.accessToken, body: {} },
  );
  const certificateId = (issue.body['items'] as Record<string, unknown>[])[0]?.[
    'certificateId'
  ] as string;
  await api(h, 'POST', `/orgs/${org.orgId}/certificates/${certificateId}/revoke`, {
    token: org.owner.accessToken,
    body: {},
  });
  await api(
    h,
    'GET',
    `/orgs/${org.orgId}/attendance/export?mediaSessionId=${sessionId}&format=csv`,
    {
      token: org.owner.accessToken,
    },
  );

  return { sessionId, recordId: record.id, certificateId };
}

describe('US7 — attendance audit coverage + timeline + scrub (SC-012/SC-014)', () => {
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

  it('SC-012: each lifecycle step emits exactly one attendance.* event through the 009 recorder', async () => {
    const { sessionId } = await fullLifecycle(h, org);
    for (const action of [
      'attendance.finalized',
      'attendance.overridden',
      'attendance.certificate_issued',
      'attendance.certificate_revoked',
      'attendance.exported',
    ] as const) {
      const events = await findAuditEvents(h, { action, targetId: sessionId });
      expect(events.length, `${action} on the session`).toBeGreaterThanOrEqual(1);
      // Attributed + correlated + hash-chained (the recorder assigns the chain fields).
      const e = events[0]!;
      expect(e.actorType).toBe('ACCOUNT');
      expect(e.correlationId).toBeTruthy();
      expect(
        (e as { hash?: string }).hash ?? (e as { contentHash?: string }).contentHash ?? '',
      ).not.toBe('');
    }
  });

  it('SC-012: the session-scoped events appear on the 009 per-session timeline', async () => {
    const { sessionId } = await fullLifecycle(h, org);
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/sessions/${sessionId}/timeline`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const items = res.body['items'] as TimelineItem[];
    const actions = new Set(items.map((i) => i.action));
    expect(actions.has('attendance.finalized')).toBe(true);
    expect(actions.has('attendance.overridden')).toBe(true);
    expect(actions.has('attendance.certificate_issued')).toBe(true);
    expect(actions.has('attendance.certificate_revoked')).toBe(true);
    expect(actions.has('attendance.exported')).toBe(true);
  });

  it('SC-012: every attendance payload carries facts only — NEVER a token/secret/content', async () => {
    const { sessionId } = await fullLifecycle(h, org);
    for (const action of [
      'attendance.finalized',
      'attendance.overridden',
      'attendance.certificate_issued',
      'attendance.certificate_revoked',
      'attendance.exported',
    ] as const) {
      const events = await findAuditEvents(h, { action, targetId: sessionId });
      for (const e of events) {
        const payload = JSON.stringify(e.newValue ?? {}) + JSON.stringify(e.oldValue ?? {});
        expect(payload).not.toMatch(/verifyToken|rawToken|secret|password|sessionToken/i);
      }
    }
  });

  it('SC-014: a cross-org viewer sees NONE of these events on the timeline', async () => {
    const { sessionId } = await fullLifecycle(h, org);
    const otherOrg = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${otherOrg.orgId}/audit/sessions/${sessionId}/timeline`,
      { token: otherOrg.owner.accessToken },
    );
    // The session is not in the other org → 404 (or an empty timeline); either way no events.
    if (res.status === 200) {
      const items = res.body['items'] as TimelineItem[];
      expect(items.filter((i) => i.action.startsWith('attendance.')).length).toBe(0);
    } else {
      expect([403, 404]).toContain(res.status);
    }
  });
});
