/**
 * T078 — US1 (SC-011, FR-026): the presenter-drop phantom-share sweep. When a
 * presenter of an active share is swept to DISCONNECTED (reconnect window elapsed),
 * the reconcile sweeper ends the share (STOPPED, endReason presenter_disconnected),
 * clears the active pointer, records screen_share.stopped, and emits a
 * session:share_stopped delta — no phantom share lingers. A live (heartbeat-
 * refreshed) presenter is NOT swept.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { SessionReconcileSweeper } from '../src/media/session-reconcile.sweeper.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { connectedHost, RecordingSessionRealtimeAdapter, startShare } from './media-helpers.js';

describe('Screen-share phantom-share sweep (T078, SC-011)', () => {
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

  it('a presenter swept to DISCONNECTED → the active share ends (recorded) + a share_stopped delta', async () => {
    const { meeting, hostToken, participantId } = await connectedHost(
      h,
      org,
      org.owner.accessToken,
    );
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    const shareEventId = start.body['shareEventId'] as string;

    // Age the presenter's lastSeenAt beyond the reconnect window so the sweep claims it.
    await h.prisma.participantMediaState.update({
      where: { id: participantId },
      data: { lastSeenAt: new Date(Date.now() - 3600_000) },
    });

    const sweeper = h.app.get(SessionReconcileSweeper);
    await sweeper.sweep();

    const ended = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(ended.endedAt).not.toBeNull();
    expect(ended.endReason).toBe('presenter_disconnected');

    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.activeShareEventId).toBeNull();

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const stopped = await findAuditEvents(h, {
      action: 'screen_share.stopped',
      targetId: session.id,
    });
    expect(stopped.length).toBeGreaterThanOrEqual(1);
    expect(
      realtime.shareStops.filter((s) => s.payload.shareEventId === shareEventId).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('a live (recently-seen) presenter is NOT swept — the share stays active', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    const shareEventId = start.body['shareEventId'] as string;
    // lastSeenAt is fresh (just connected) — the sweep must not claim it.
    const sweeper = h.app.get(SessionReconcileSweeper);
    await sweeper.sweep();
    const stillActive = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(stillActive.endedAt).toBeNull();
  });
});
