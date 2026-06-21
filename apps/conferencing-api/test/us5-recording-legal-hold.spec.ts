/**
 * T047 — CRITICAL PATH (SC-008, FR-021): legal hold suppresses retention deletion.
 * A due+held recording is SKIPPED (media preserved, status FINALIZED) +
 * legal_hold_suppressed recorded; lifting the hold lets the next sweep delete it
 * (the hold delays, never cancels); both the suppression and the eventual deletion
 * are recorded; the pure predicate returns false while held.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { RecordingRetentionSweeper } from '../src/recording/recording-retention.sweeper.js';
import { isRecordingRetentionDue } from '../src/recording/recording-retention-policy.port.js';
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

describe('US5 — legal hold suppresses deletion (T047, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: RecordingRetentionSweeper;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function dueHeldRecording(): Promise<{ recordingId: string; storageKey: string }> {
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
      data: {
        retentionDueAt: new Date(Date.now() - 60_000),
        legalHold: true,
        retentionPolicyApplied: 'short-test',
      },
    });
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    return { recordingId, storageKey: recording.storageKey as string };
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

  it('a due+held recording is SKIPPED (media preserved, FINALIZED) + legal_hold_suppressed recorded', async () => {
    const { recordingId, storageKey } = await dueHeldRecording();
    const path = join(process.env['RECORDING_STORAGE_DIR'] as string, storageKey);

    await sweeper.sweepDueRecordings();

    // The media is preserved + the status stays FINALIZED.
    await expect(stat(path)).resolves.toBeTruthy();
    const after = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(after.status).toBe('FINALIZED');
    expect(after.storageKey).toBe(storageKey);
    // The suppression is recorded.
    const suppressed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.legal_hold_suppressed',
      targetId: recordingId,
    });
    expect(suppressed.length).toBeGreaterThanOrEqual(1);
    const lifecycle = await h.prisma.recordingLifecycleEvent.findMany({
      where: { recordingId, eventType: 'LEGAL_HOLD_SUPPRESSED' },
    });
    expect(lifecycle.length).toBeGreaterThanOrEqual(1);
  });

  it('lifting the hold lets the next sweep delete it (the hold delays, never cancels)', async () => {
    const { recordingId } = await dueHeldRecording();
    await sweeper.sweepDueRecordings();
    expect((await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } })).status).toBe(
      'FINALIZED',
    );

    // Lift the hold.
    await h.prisma.vmRecording.update({ where: { id: recordingId }, data: { legalHold: false } });
    await sweeper.sweepDueRecordings();
    const after = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(after.status).toBe('DELETED_BY_RETENTION');
    const deleted = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.retention_deleted',
      targetId: recordingId,
    });
    expect(deleted.length).toBe(1);
  });

  it('the pure predicate returns false while held (guards the claim)', () => {
    const now = new Date();
    const due = {
      status: 'FINALIZED',
      retentionDueAt: new Date(now.getTime() - 1000),
      legalHold: true,
    };
    expect(isRecordingRetentionDue(due, now)).toBe(false);
    expect(isRecordingRetentionDue({ ...due, legalHold: false }, now)).toBe(true);
  });
});
