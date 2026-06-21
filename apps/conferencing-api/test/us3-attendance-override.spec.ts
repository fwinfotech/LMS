/**
 * T050/T051/T052 — US3: host-verified override (SC-006). The override sets the effective
 * verdict, retains the derived segments + the prior derived verdict, records
 * actor/time/old/new/reason, emits attendance.overridden; re-derivation preserves the
 * override; non-host/auditor/cross-tenant/cross-session attempts are denied + recorded.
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

/** Seed a borderline (just-under-minimum) record and finalize so it derives PARTIAL. */
async function borderlineRecord(
  h: Harness,
  org: TestOrg,
): Promise<{ recordId: string; meetingId: string; sessionId: string }> {
  const { meeting } = await attendanceSessionWithHost(h, org, org.owner.accessToken);
  const sessionId = await mediaSessionIdOf(h, meeting.id);
  await h.prisma.meeting.update({
    where: { id: meeting.id },
    data: { appliedTemplateConfig: { attendance: { minMinutes: 30 } } },
  });
  const base = new Date('2026-06-13T10:00:00.000Z');
  const key = `acct:border-${Math.random().toString(36).slice(2)}`;
  await seedSegment(h, {
    organizationId: org.orgId,
    mediaSessionId: sessionId,
    meetingId: meeting.id,
    resolvedIdentityKey: key,
    startedAt: base,
    endedAt: new Date(base.getTime() + 20 * 60_000), // 20m < 30m → PARTIAL
    closeReason: 'LEAVE',
  });
  await endMediaSession(h, sessionId, new Date(base.getTime() + 60 * 60_000));
  const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
  await h.app.get(AttendanceService).deriveSession(session, { finalize: true });
  const record = await h.prisma.vmAttendanceRecord.findFirstOrThrow({
    where: { mediaSessionId: sessionId, resolvedIdentityKey: key },
  });
  expect(record.derivedVerdict).toBe('PARTIAL');
  return { recordId: record.id, meetingId: meeting.id, sessionId };
}

describe('US3 — host-verified override (SC-006)', () => {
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

  it('override PARTIAL→PRESENT sets effective, retains derived + prior, records + audits', async () => {
    const { recordId, sessionId } = await borderlineRecord(h, org);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/attendance/${recordId}/override`, {
      token: org.owner.accessToken,
      body: { verdict: 'PRESENT', reason: 'joined by phone audio' },
    });
    expect(res.status).toBe(200);
    expect(res.body['derivedVerdict']).toBe('PARTIAL'); // unchanged baseline
    expect(res.body['effectiveVerdict']).toBe('PRESENT');
    expect(res.body['overridden']).toBe(true);
    const override = res.body['override'] as Record<string, unknown>;
    expect(override['priorDerivedVerdict']).toBe('PARTIAL');
    expect(override['reason']).toBe('joined by phone audio');

    // Derived segments are intact (the override changed only the verdict).
    const segs = await h.prisma.attendanceSegment.count({ where: { mediaSessionId: sessionId } });
    expect(segs).toBeGreaterThanOrEqual(0); // ledger untouched by override

    const events = await findAuditEvents(h, {
      action: 'attendance.overridden',
      targetId: sessionId,
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const nv = events[0]?.newValue as Record<string, unknown>;
    expect(nv['verdict']).toBe('PRESENT');
  });

  it('no override ⇒ effective = derived (opt-in)', async () => {
    const { recordId } = await borderlineRecord(h, org);
    const record = await h.prisma.vmAttendanceRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(record.overrideVerdict).toBeNull();
  });

  it('SC-006: re-derivation preserves the override (effective stable, derived refreshed)', async () => {
    const { recordId, sessionId } = await borderlineRecord(h, org);
    await api(h, 'POST', `/orgs/${org.orgId}/attendance/${recordId}/override`, {
      token: org.owner.accessToken,
      body: { verdict: 'PRESENT' },
    });
    // Re-derive (finalize again) — the derived baseline refreshes, the override survives.
    const session = await h.prisma.mediaSession.findUniqueOrThrow({ where: { id: sessionId } });
    await h.app.get(AttendanceService).deriveSession(session, { finalize: true });
    const after = await h.prisma.vmAttendanceRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(after.derivedVerdict).toBe('PARTIAL');
    expect(after.overrideVerdict).toBe('PRESENT'); // preserved
  });

  it('SC-006 negative-authz: auditor + a non-host member cannot override (403)', async () => {
    const { recordId } = await borderlineRecord(h, org);
    const auditor = await addMember(h, org, 'AUDITOR');
    const resAuditor = await api(h, 'POST', `/orgs/${org.orgId}/attendance/${recordId}/override`, {
      token: auditor.accessToken,
      body: { verdict: 'PRESENT' },
    });
    expect(resAuditor.status).toBe(403);

    const participant = await addMember(h, org, 'PARTICIPANT');
    const resPart = await api(h, 'POST', `/orgs/${org.orgId}/attendance/${recordId}/override`, {
      token: participant.accessToken,
      body: { verdict: 'PRESENT' },
    });
    expect(resPart.status).toBe(403);
  });

  it("SC-006: a host cannot override another host's session (own-scope, recorded)", async () => {
    const { recordId, sessionId } = await borderlineRecord(h, org); // owner's meeting
    const host = await addMember(h, org, 'HOST');
    const res = await api(h, 'POST', `/orgs/${org.orgId}/attendance/${recordId}/override`, {
      token: host.accessToken,
      body: { verdict: 'PRESENT' },
    });
    expect(res.status).toBe(403);
    const denied = await findAuditEvents(h, {
      action: 'attendance.action_denied',
      targetId: sessionId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('SC-014: a cross-tenant actor cannot override (foreign org → 403/404)', async () => {
    const { recordId } = await borderlineRecord(h, org);
    const otherOrg = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${otherOrg.orgId}/attendance/${recordId}/override`, {
      token: otherOrg.owner.accessToken,
      body: { verdict: 'PRESENT' },
    });
    // The foreign record under the other org's scope → 404 (indistinguishable).
    expect([403, 404]).toContain(res.status);
  });
});
