/**
 * T046 — US4 (SC-006, FR-017/FR-018/FR-019/FR-020): host-authoritative presenter
 * spotlight. The host sets the spotlight (recorded before/after, share_state push),
 * clears it, and it resolves sensibly when the spotlighted share ends; with
 * SCREEN_SHARE_AUTO_SPOTLIGHT=true a start auto-spotlights; a non-host attempt →
 * 403 SHARE_SPOTLIGHT_DENIED (recorded); concurrent changes converge (LWW).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetApiEnvCache } from '../src/config/env.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  setSpotlight,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('US4 presenter spotlight (T046, SC-006)', () => {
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

  it('US4-AS1: host spotlights an active presenter → 200, state set, recorded before/after, share_state push', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    await startShare(h, hostToken, meeting.id, 'SCREEN');

    const before = realtime.shareStates.filter((s) => s.meetingId === meeting.id).length;
    const res = await setSpotlight(h, hostToken, meeting.id, participantId);
    expect(res.status).toBe(200);
    expect(res.body['spotlightParticipantId']).toBe(participantId);
    expect(res.body['previousParticipantId']).toBeNull();

    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.spotlightParticipantId).toBe(participantId);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const changed = await findAuditEvents(h, {
      action: 'screen_share.spotlight_changed',
      targetId: session.id,
    });
    expect(changed.length).toBeGreaterThanOrEqual(1);
    expect((changed[0]!.newValue as Record<string, unknown>)['spotlightParticipantId']).toBe(
      participantId,
    );
    expect(realtime.shareStates.filter((s) => s.meetingId === meeting.id).length).toBeGreaterThan(
      before,
    );
  });

  it('US4-AS2: un-spotlight clears it; when the spotlighted share ends the spotlight resolves (cleared)', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    await setSpotlight(h, hostToken, meeting.id, participantId);

    const clear = await setSpotlight(h, hostToken, meeting.id, null);
    expect(clear.status).toBe(200);
    expect(clear.body['spotlightParticipantId']).toBeNull();
    expect(clear.body['previousParticipantId']).toBe(participantId);

    // Re-spotlight, then stop the share → spotlight resolves (cleared) for all (FR-020).
    await setSpotlight(h, hostToken, meeting.id, participantId);
    await stopShare(h, hostToken, meeting.id);
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.spotlightParticipantId).toBeNull();
  });

  it('US4-AS4: a non-host spotlight attempt → 403 SHARE_SPOTLIGHT_DENIED, recorded, spotlight unchanged', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const participant = await joinParticipant(h, meeting, 'Non Host Spotlighter');

    const res = await setSpotlight(h, participant.sessionToken, meeting.id, participantId);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('SHARE_SPOTLIGHT_DENIED');
    const denied = await findAuditEvents(h, {
      action: 'screen_share.spotlight_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.spotlightParticipantId).toBeNull();
  });

  it('US4-AS6: a non-host spotlight target → 404 when not in the room; LWW converges on repeated host changes', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    // Unknown target → 404.
    const bad = await setSpotlight(
      h,
      hostToken,
      meeting.id,
      '00000000-0000-4000-8000-000000000000',
    );
    expect(bad.status).toBe(404);
    // Two host changes converge to the last write.
    await setSpotlight(h, hostToken, meeting.id, participantId);
    const cleared = await setSpotlight(h, hostToken, meeting.id, null);
    expect(cleared.body['spotlightParticipantId']).toBeNull();
  });
});

describe('US4 auto-spotlight policy (T046, FR-018)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();
  const prev = process.env['SCREEN_SHARE_AUTO_SPOTLIGHT'];

  beforeAll(async () => {
    process.env['SCREEN_SHARE_AUTO_SPOTLIGHT'] = 'true';
    resetApiEnvCache();
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
    if (prev === undefined) delete process.env['SCREEN_SHARE_AUTO_SPOTLIGHT'];
    else process.env['SCREEN_SHARE_AUTO_SPOTLIGHT'] = prev;
    resetApiEnvCache();
  });

  it('US4-AS3: with SCREEN_SHARE_AUTO_SPOTLIGHT=true an authorized start raises the presenter to spotlight', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    expect(start.status).toBe(201);
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.autoSpotlightOnShare).toBe(true);
    expect(state.spotlightParticipantId).toBe(participantId);
  });
});
