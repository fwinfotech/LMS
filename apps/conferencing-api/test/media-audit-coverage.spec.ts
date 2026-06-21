/**
 * T079 — SC-010 (CRITICAL PATH): every trust-relevant media control action emits
 * with actor/target/action/before-after/timestamp/correlation; self-mute /
 * camera / audio-first / personal-layout / noise-suppression / renewal emit NO
 * audit event (telemetry only — C8); no audit payload contains a token/secret or
 * PII beyond the claimed display name (FR-031, R10).
 */
import { MEDIA_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  admittedHost,
  admittedParticipant,
  connectSession,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
  renewMediaToken,
  setMode,
  updateSelf,
  waitingParticipant,
} from './media-helpers.js';

describe('Media audit coverage (T079, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('media.credential_issued carries actor/target/correlation and NO token', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Audit Mint',
    );
    const mint = await mintMediaToken(h, sessionToken);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const events = await findAuditEvents(h, {
      action: 'media.credential_issued',
      targetId: session.id,
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const ev = events[0];
    expect(ev?.actorType).toBe('GUEST');
    expect(ev?.targetType).toBe('MediaSession');
    expect(typeof ev?.correlationId).toBe('string');
    expect(JSON.stringify(ev)).not.toContain(mint.body['mediaToken']);
  });

  it('media.access_refused carries the reason (not_admitted)', async () => {
    const { meeting, sessionToken } = await waitingParticipant(
      h,
      org,
      org.owner.accessToken,
      'Audit Refuse',
    );
    await mintMediaToken(h, sessionToken);
    const events = await findAuditEvents(h, {
      action: 'media.access_refused',
      targetId: meeting.id,
    });
    expect(events[0]?.newValue).toMatchObject({ reason: 'not_admitted' });
  });

  it('media.mode_changed records old→new + actor; media.mode_change_denied records the attempt', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await setMode(h, hostToken, meeting.id, 'CLASS');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const changed = await findAuditEvents(h, {
      action: 'media.mode_changed',
      targetId: session.id,
    });
    expect(changed[0]?.oldValue).toMatchObject({ mode: 'CONSULTATION' });
    expect(changed[0]?.newValue).toMatchObject({ mode: 'CLASS' });

    const { participantSession, beginArrival } = await import('./lobby-helpers.js');
    const partToken = await participantSession(h, meeting, 'Denied Actor');
    await beginArrival(h, partToken);
    await setMode(h, partToken, meeting.id, 'PRIVATE');
    const denied = await findAuditEvents(h, {
      action: 'media.mode_change_denied',
      targetId: meeting.id,
    });
    expect(denied[0]?.newValue).toMatchObject({ attemptedMode: 'PRIVATE' });
  });

  it('self-mute / camera / audio-first / noise / renewal emit NO audit event (C8)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'No Audit Self',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });

    // Promote to CONNECTED for renewal path.
    const before = await h.prisma.auditEvent.count({
      where: { targetId: { in: [session.id, meeting.id] }, action: { startsWith: 'media.' } },
    });
    await updateSelf(h, sessionToken, meeting.id, { micMuted: false });
    await updateSelf(h, sessionToken, meeting.id, { cameraOn: true });
    await updateSelf(h, sessionToken, meeting.id, { audioFirst: true });
    await updateSelf(h, sessionToken, meeting.id, { noiseSuppression: true });
    await renewMediaToken(h, sessionToken); // same role → no re-audit
    const after = await h.prisma.auditEvent.count({
      where: { targetId: { in: [session.id, meeting.id] }, action: { startsWith: 'media.' } },
    });
    expect(after).toBe(before);
  });

  it('no media audit payload contains a token/secret key', async () => {
    const all = await h.prisma.auditEvent.findMany({
      where: { action: { in: [...MEDIA_ACTIONS] } },
    });
    for (const ev of all) {
      const blob = JSON.stringify({ o: ev.oldValue, n: ev.newValue }).toLowerCase();
      expect(blob).not.toContain('token');
      expect(blob).not.toContain('secret');
    }
  });
});
