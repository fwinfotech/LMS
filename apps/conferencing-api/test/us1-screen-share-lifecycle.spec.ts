/**
 * T018 — US1 (SC-001, FR-001/FR-003/FR-004): an authorized host starts a
 * screen/window/tab share → 201 with an AUGMENTED media credential (carries the
 * screen-share publish capability the base credential lacks), a STARTED row +
 * screen_share.started audited (content type, NO content); stop → 204 + STOPPED +
 * screen_share.stopped + the active pointer cleared, idempotent; a
 * source-unavailable stop ends cleanly; a second participant's share-state read
 * shows the active share distinct from camera. The media frames are mocked
 * (serverUrl null).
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
  connectedHost,
  getShare,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  startShare,
  stopShare,
} from './media-helpers.js';

/** Decode a JWT payload (no verification — we only inspect the grant). */
function jwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

function publishSources(token: string): string[] {
  const payload = jwtPayload(token);
  const video = (payload['video'] ?? {}) as Record<string, unknown>;
  const sources = video['canPublishSources'];
  return Array.isArray(sources) ? (sources as string[]) : [];
}

describe('US1 screen-share lifecycle (T018, SC-001)', () => {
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

  it('US1-AS1: host starts a SCREEN share → augmented credential + STARTED row + audit', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );

    const res = await startShare(h, hostToken, meeting.id, 'SCREEN');
    expect(res.status).toBe(201);
    expect(res.body['contentType']).toBe('SCREEN');
    expect(res.body['presenterParticipantId']).toBe(participantId);
    expect(res.body['serverUrl']).toBeNull();
    expect(res.body['replacedShareEventId']).toBeNull();
    const shareEventId = res.body['shareEventId'] as string;
    expect(typeof shareEventId).toBe('string');

    // The augmented credential carries the screen-share publish capability that the
    // base credential lacks (control-plane authorized).
    const augmented = res.body['mediaToken'] as string;
    expect(publishSources(augmented)).toContain('screen_share');

    // The STARTED row exists (endedAt null) and the active pointer is set.
    const event = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(event.eventType).toBe('STARTED');
    expect(event.endedAt).toBeNull();
    expect(event.contentType).toBe('SCREEN');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.activeShareEventId).toBe(shareEventId);

    // screen_share.started audited with the content type, no shared content.
    const events = await findAuditEvents(h, {
      action: 'screen_share.started',
      targetId: state.mediaSessionId,
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const newValue = events[0]!.newValue as Record<string, unknown>;
    expect(newValue['contentType']).toBe('SCREEN');
    expect(JSON.stringify(newValue)).not.toMatch(/token|secret/i);

    // The realtime delta was published.
    expect(
      realtime.shareStarts.filter((s) => s.meetingId === meeting.id).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('US1-AS1: WINDOW and TAB content types are recorded', async () => {
    for (const contentType of ['WINDOW', 'TAB'] as const) {
      const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
      const res = await startShare(h, hostToken, meeting.id, contentType);
      expect(res.status).toBe(201);
      expect(res.body['contentType']).toBe(contentType);
      const event = await h.prisma.screenShareEvent.findUniqueOrThrow({
        where: { id: res.body['shareEventId'] as string },
      });
      expect(event.contentType).toBe(contentType);
    }
  });

  it('US1-AS3: presenter stops → 204, STOPPED appended, pointer cleared, audited; duplicate stop idempotent', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    const shareEventId = start.body['shareEventId'] as string;

    const stop = await stopShare(h, hostToken, meeting.id);
    expect(stop.status).toBe(204);

    const started = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(started.endedAt).not.toBeNull();
    expect(started.endReason).toBe('presenter_stopped');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.activeShareEventId).toBeNull();
    const stoppedEvents = await h.prisma.screenShareEvent.findMany({
      where: { screenShareStateId: state.id, eventType: 'STOPPED' },
    });
    expect(stoppedEvents.length).toBeGreaterThanOrEqual(1);

    const audited = await findAuditEvents(h, {
      action: 'screen_share.stopped',
      targetId: state.mediaSessionId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);

    // A duplicate stop is an idempotent 204 no-op.
    const dup = await stopShare(h, hostToken, meeting.id);
    expect(dup.status).toBe(204);
  });

  it('US1-AS4: source-unavailable stop ends cleanly (stop path) + records stop', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    const shareEventId = start.body['shareEventId'] as string;
    // The client signalling source-unavailable is the stop path.
    const stop = await stopShare(h, hostToken, meeting.id, shareEventId);
    expect(stop.status).toBe(204);
    const ended = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(ended.endedAt).not.toBeNull();
  });

  it('US1-AS2: a second participant sees the active share distinct from camera in the share-state read', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const second = await joinParticipant(h, meeting, 'Viewer Two');
    const start = await startShare(h, hostToken, meeting.id, 'WINDOW');
    const shareEventId = start.body['shareEventId'] as string;

    const view = await getShare(h, second.sessionToken, meeting.id);
    expect(view.status).toBe(200);
    const active = view.body['activeShare'] as Record<string, unknown> | null;
    expect(active).not.toBeNull();
    expect(active!['shareEventId']).toBe(shareEventId);
    expect(active!['contentType']).toBe('WINDOW');
    // The active share is a distinct entity from any camera/roster state.
    expect(active!['presenterParticipantId']).toBeTruthy();
  });
});
