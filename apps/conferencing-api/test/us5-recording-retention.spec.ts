/**
 * T046 — CRITICAL PATH (SC-007/SC-009, FR-019/FR-020/FR-022): server-authoritative
 * idempotent retention deletion. A due recording's media is deleted exactly once +
 * recorded; a re-run/overlap/missed-tick neither double-deletes/errors/resurrects; a
 * safe per-vertical default applies; the record/contentHash/custody SURVIVE media
 * deletion; a permitted access to deleted media returns 409 (still logged).
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { RecordingRetentionSweeper } from '../src/recording/recording-retention.sweeper.js';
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
import { issueAccess, startRecording, stopRecording } from './recording-helpers.js';

describe('US5 — retention deletion (T046, SC-007/SC-009)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: RecordingRetentionSweeper;
  const realtime = new RecordingSessionRealtimeAdapter();

  /** Finalize a recording then make it DUE (meeting ended + retentionDueAt in the past). */
  async function dueRecording(): Promise<{
    hostToken: string;
    recordingId: string;
    storageKey: string;
  }> {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    await h.prisma.vmRecording.update({
      where: { id: recordingId },
      data: { retentionDueAt: new Date(Date.now() - 60_000), retentionPolicyApplied: 'short-test' },
    });
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    return { hostToken: host.hostToken, recordingId, storageKey: recording.storageKey as string };
  }

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(RecordingRetentionSweeper);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a due recording is deleted server-side: media gone, DELETED_BY_RETENTION, record survives, recorded', async () => {
    const { recordingId, storageKey } = await dueRecording();
    const before = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    const contentHash = before.contentHash;
    const path = join(process.env['RECORDING_STORAGE_DIR'] as string, storageKey);

    const deleted = await sweeper.sweepDueRecordings();
    expect(deleted).toBeGreaterThanOrEqual(1);

    // The media file is gone.
    await expect(stat(path)).rejects.toThrow();
    const after = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(after.status).toBe('DELETED_BY_RETENTION');
    expect(after.storageKey).toBeNull();
    expect(after.sizeBytes).toBeNull();
    expect(after.deletedAt).not.toBeNull();
    expect(after.deletionReason).toBe('RETENTION_EXPIRY');
    // The record + contentHash + custody SURVIVE (FR-022/SC-009).
    expect(after.contentHash).toBe(contentHash);
    const recorded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.retention_deleted',
      targetId: recordingId,
    });
    expect(recorded.length).toBe(1);
    const lifecycle = await h.prisma.recordingLifecycleEvent.findMany({
      where: { recordingId, eventType: 'RETENTION_DELETED' },
    });
    expect(lifecycle.length).toBe(1);
  });

  it('re-running the sweep is idempotent — no double-delete, no error, no resurrection', async () => {
    const { recordingId } = await dueRecording();
    await sweeper.sweepDueRecordings();
    const afterFirst = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(afterFirst.status).toBe('DELETED_BY_RETENTION');

    // Re-run (and a simulated overlapping tick) — the row is no longer FINALIZED-due.
    await sweeper.sweepDueRecordings();
    await sweeper.sweepDueRecordings();
    const afterSecond = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(afterSecond.status).toBe('DELETED_BY_RETENTION');
    expect(afterSecond.storageKey).toBeNull();
    // Exactly ONE retention_deleted audit event (no double-delete).
    const recorded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.retention_deleted',
      targetId: recordingId,
    });
    expect(recorded.length).toBe(1);
  });

  it('a recording that becomes due between runs is picked up on the next run (missed-tick recovery)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    // First sweep — not yet due (retentionDueAt null while live).
    await sweeper.sweepDueRecordings();
    expect((await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } })).status).toBe(
      'FINALIZED',
    );

    // Now it becomes due (a missed tick / the meeting ended).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    await h.prisma.vmRecording.update({
      where: { id: recordingId },
      data: { retentionDueAt: new Date(Date.now() - 1000) },
    });
    await sweeper.sweepDueRecordings();
    expect((await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } })).status).toBe(
      'DELETED_BY_RETENTION',
    );
  });

  it('a permitted access to deleted media → 409 RECORDING_DELETED_BY_RETENTION (still logged)', async () => {
    const { hostToken, recordingId } = await dueRecording();
    await sweeper.sweepDueRecordings();

    const res = await issueAccess(h, hostToken, recordingId, 'VIEW');
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('RECORDING_DELETED_BY_RETENTION');
    const denied = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'ACCESS_DENIED', reason: 'deleted_by_retention' },
    });
    expect(denied.length).toBeGreaterThan(0);
  });
});
