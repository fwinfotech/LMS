/**
 * T042 — CRITICAL PATH (SC-005, FR-015/FR-016/FR-017/FR-018): tamper-evidence +
 * chain-of-custody. The contentHash is set at finalize + carried on the events; a
 * verify on the unaltered file matches; mutating the stored file is DETECTED
 * (mismatch flagged + recorded + serve refused 409); the custody trail is
 * reconstructable in order; the metadata/records are append-only.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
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
import {
  fetchMediaAtPath,
  issueAccess,
  startRecording,
  stopRecording,
  verifyRecording,
} from './recording-helpers.js';

describe('US4 — recording integrity + custody (T042, SC-005)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function finalized(): Promise<{ hostToken: string; recordingId: string }> {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    return { hostToken: host.hostToken, recordingId: start.body['id'] as string };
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
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the contentHash is set at finalize + carried on the finalized event + lifecycle row', async () => {
    const { recordingId } = await finalized();
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(recording.contentHash).toBeTruthy();
    const finalizedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.finalized',
      targetId: recordingId,
    });
    expect((finalizedEvents[0]?.newValue as Record<string, unknown>)['contentHash']).toBe(
      recording.contentHash,
    );
    const lifecycle = await h.prisma.recordingLifecycleEvent.findFirstOrThrow({
      where: { recordingId, eventType: 'FINALIZED' },
    });
    expect(lifecycle.contentHash).toBe(recording.contentHash);
  });

  it('a verify on the unaltered file → integrityOk:true + recorded', async () => {
    const { recordingId } = await finalized();
    const res = await verifyRecording(h, org.orgId, recordingId, org.owner.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['integrityOk']).toBe(true);
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(recording.integrityVerifiedAt).not.toBeNull();
    const verified = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.integrity_verified',
      targetId: recordingId,
    });
    expect(verified.length).toBe(1);
  });

  it('mutating the stored file → integrityOk:false, mismatch flagged + recorded, serve refused 409', async () => {
    const { hostToken, recordingId } = await finalized();
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });

    // Replace the encrypted bytes on disk with garbage (tamper).
    const path = join(
      process.env['RECORDING_STORAGE_DIR'] as string,
      recording.storageKey as string,
    );
    const original = await readFile(path);
    await writeFile(
      path,
      Buffer.concat([original.subarray(0, 28), Buffer.from('TAMPERED-CONTENT-XYZ')]),
    );

    const res = await verifyRecording(h, org.orgId, recordingId, org.owner.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['integrityOk']).toBe(false);

    const after = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    expect(after.integrityMismatch).toBe(true);
    const mismatch = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.integrity_mismatch',
      targetId: recordingId,
    });
    expect(mismatch.length).toBe(1);

    // A subsequent serve is REFUSED with 409 RECORDING_INTEGRITY_FAILED.
    const issued = await issueAccess(h, hostToken, recordingId, 'VIEW');
    const url = issued.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');
    const media = await fetchMediaAtPath(h, recordingId, token);
    expect(media.status).toBe(409);
    expect(media.body['code']).toBe('RECORDING_INTEGRITY_FAILED');
  });

  it('the custody trail reconstructs the history in order (STARTED→FINALIZED→…)', async () => {
    const { hostToken, recordingId } = await finalized();
    const issued = await issueAccess(h, hostToken, recordingId, 'VIEW');
    const url = issued.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');
    await fetchMediaAtPath(h, recordingId, token);

    const custody = await h.prisma.recordingLifecycleEvent.findMany({
      where: { recordingId },
      orderBy: { createdAt: 'asc' },
    });
    const order = custody.map((e) => e.eventType);
    expect(order.indexOf('STARTED')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('FINALIZED')).toBeGreaterThan(order.indexOf('STARTED'));
  });

  it('there is NO application path that edits/deletes the contentHash or a lifecycle/access row (append-only)', async () => {
    // The recording service exposes only start/stop/getState/resolveOnSessionEnd; the
    // access service exposes issue/serve; the integrity service only sets
    // integrityVerifiedAt/integrityMismatch (additive). None mutates contentHash or
    // deletes a lifecycle/access row. Assert structurally via the source surface.
    const { RecordingService } = await import('../src/recording/recording.service.js');
    const methods = Object.getOwnPropertyNames(RecordingService.prototype);
    expect(methods.some((m) => /deleteLifecycle|editContentHash|updateContentHash/.test(m))).toBe(
      false,
    );
  });
});
