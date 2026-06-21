/**
 * T061 — US4 CRITICAL PATH (SC-008): host-authoritative adaptive room modes. A
 * host sets each of the 5 modes (recorded media.mode_changed, broadcast); a
 * non-host attempt → 403 PERMISSION_DENIED + recorded media.mode_change_denied
 * (mode unchanged, default-deny); concurrent changes resolve last-write-wins and
 * the room converges (FR-021/FR-022/FR-023).
 */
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
  RecordingSessionRealtimeAdapter,
  setMode,
} from './media-helpers.js';

const MODES = ['CONSULTATION', 'CLASS', 'PRIVATE', 'OBSERVATION', 'LOW_BANDWIDTH'] as const;

describe('US4 room mode (T061, SC-008)', () => {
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

  it('US4-AS1..AS5: a host sets each of the 5 modes — recorded + broadcast', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    let previous = 'CONSULTATION';
    for (const mode of MODES) {
      const res = await setMode(h, hostToken, meeting.id, mode);
      expect(res.status, `set ${mode}`).toBe(200);
      expect(res.body['mode']).toBe(mode);
      expect(res.body['previousMode']).toBe(previous);
      expect(typeof res.body['changedByActor']).toBe('string');
      expect(typeof res.body['correlationId']).toBe('string');

      const session = await h.prisma.mediaSession.findFirstOrThrow({
        where: { meetingId: meeting.id },
      });
      expect(session.mode).toBe(mode);

      const audited = await findAuditEvents(h, {
        action: 'media.mode_changed',
        targetId: session.id,
      });
      expect(audited.some((a) => (a.newValue as { mode?: string })?.mode === mode)).toBe(true);
      expect(realtime.modes.some((m) => m.meetingId === meeting.id && m.mode.mode === mode)).toBe(
        true,
      );
      previous = mode;
    }
  });

  it('US4-AS6 (default-deny): a non-host (participant) mode change → 403 PERMISSION_DENIED, mode unchanged, recorded', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await setMode(h, hostToken, meeting.id, 'CLASS'); // host sets a known mode

    // A participant on the SAME meeting attempts a mode change.
    const { participantSession, beginArrival } = await import('./lobby-helpers.js');
    const partToken = await participantSession(h, { ...meeting }, 'Sneaky Participant');
    await beginArrival(h, partToken);
    const res = await setMode(h, partToken, meeting.id, 'PRIVATE');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(session.mode).toBe('CLASS'); // unchanged

    const denied = await findAuditEvents(h, {
      action: 'media.mode_change_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    expect(denied[0]?.newValue).toMatchObject({ attemptedMode: 'PRIVATE' });
  });

  it('US4-AS7 (LWW): two concurrent host changes converge to one mode, both recorded, never contradictory', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await setMode(h, hostToken, meeting.id, 'CONSULTATION');

    const [a, b] = await Promise.all([
      setMode(h, hostToken, meeting.id, 'CLASS'),
      setMode(h, hostToken, meeting.id, 'PRIVATE'),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    // The room converged to exactly one of the two requested modes (LWW).
    expect(['CLASS', 'PRIVATE']).toContain(session.mode);

    // Both changes were recorded (no lost write).
    const changed = await findAuditEvents(h, {
      action: 'media.mode_changed',
      targetId: session.id,
    });
    const recordedModes = changed.map((c) => (c.newValue as { mode?: string })?.mode);
    expect(recordedModes).toContain('CLASS');
    expect(recordedModes).toContain('PRIVATE');
  });

  it('an admitted participant cannot set the mode even after minting (still 403)', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Plain Participant',
    );
    const res = await setMode(h, sessionToken, meeting.id, 'CLASS');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });
});
