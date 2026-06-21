/**
 * T059 — CRITICAL PATH (SC-013, FR-005): server-authoritative resolve on
 * disconnect/session-end + egress-failure → FAILED. A host disconnect / session-end
 * while ACTIVE finalizes/stops server-side (indicator resolved for all, recorded);
 * an egress/finalize failure marks the recording FAILED (never a silent success);
 * the retentionDueAt backfill runs when the meeting ends.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { RecordingService } from '../src/recording/recording.service.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { startRecording, stopRecording } from './recording-helpers.js';

describe('recording resilience (T059, SC-013)', () => {
  let h: Harness;
  let org: TestOrg;
  let recordingService: RecordingService;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    recordingService = h.app.get(RecordingService);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a session-end while ACTIVE finalizes server-authoritatively + clears the indicator + records', async () => {
    configureRecordingEgress();
    realtime.recordingStates.length = 0;
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });

    // Simulate the meeting ending, then the 004 reconcile-driven resolve.
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    await recordingService.resolveOnSessionEnd({
      mediaSessionId: session.id,
      reason: 'SESSION_ENDED',
    });

    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(recording.status).toBe('FINALIZED');
    expect(recording.stopReason).toBe('SESSION_ENDED');
    expect(recording.contentHash).toBeTruthy();
    // The indicator resolved for all (recordingActive:false delta) — no phantom.
    const after = await h.prisma.mediaSession.findFirstOrThrow({ where: { id: session.id } });
    expect(after.recordingActive).toBe(false);
    expect(after.activeRecordingId).toBeNull();
    const cleared = realtime.recordingStates.filter(
      (s) => s.meetingId === host.meeting.id && !s.delta.recordingActive,
    );
    expect(cleared.length).toBeGreaterThan(0);
    // recording.stopped (reason SESSION_ENDED) recorded.
    const stopped = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.stopped',
      targetId: recordingId,
    });
    expect(
      stopped.some(
        (e) => (e.newValue as Record<string, unknown>)['stopReason'] === 'SESSION_ENDED',
      ),
    ).toBe(true);
    // retentionDueAt backfilled now the meeting has ended.
    expect(recording.retentionDueAt).not.toBeNull();
  });

  it('an egress/finalize failure on stop marks the recording FAILED (never a silent success) + recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    configureRecordingEgress(); // clean start
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    // Force the egress STOP to fail.
    configureRecordingEgress({ failStop: true });
    const stop = await stopRecording(h, host.hostToken, host.meeting.id);
    // The stop returns the (now FAILED) recording — not a silent success.
    expect(stop.status).toBe(200);
    expect(stop.body['status']).toBe('FAILED');

    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(recording.status).toBe('FAILED');
    expect(recording.contentHash).toBeNull(); // no usable recording claimed
    // The indicator resolved + the failure recorded.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(false);
    const failed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.failed',
      targetId: recordingId,
    });
    expect(failed.length).toBeGreaterThan(0);
    configureRecordingEgress(); // reset
  });

  it('resolveOnSessionEnd with no active recording is an idempotent no-op', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    // No recording was ever started — the resolve does nothing and does not throw.
    await expect(
      recordingService.resolveOnSessionEnd({
        mediaSessionId: session.id,
        reason: 'HOST_DISCONNECT',
      }),
    ).resolves.toBeUndefined();
  });
});
