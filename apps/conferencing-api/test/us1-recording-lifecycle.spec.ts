/**
 * T024 — CRITICAL PATH (SC-001, FR-001/FR-002/FR-003/FR-004/FR-010): the recording
 * lifecycle spine. A host starts recording → the indicator broadcasts to the WHOLE
 * room + a Recording (ACTIVE) row + recordingActive=true; the host stops → the media
 * is finalized + stored encrypted + a contentHash + the indicator clears for all; a
 * mid-recording joiner reads the indicator; start→stop→start yields distinct
 * segments; one-active-guard + idempotent stop.
 */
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
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { getRecordingState, startRecording, stopRecording } from './recording-helpers.js';

describe('US1 — recording lifecycle + indicator (T024, SC-001)', () => {
  let h: Harness;
  let org: TestOrg;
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
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('start → indicator for ALL + ACTIVE row + recordingActive=true + audit', async () => {
    realtime.recordingStates.length = 0;
    const host = await connectedHost(h, org, org.owner.accessToken);
    await joinParticipant(h, host.meeting, 'Client');

    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('ACTIVE');
    expect(res.body['segmentSequence']).toBe(0);
    expect(res.body['startedAt']).toBeTruthy();

    // A Recording (ACTIVE) row + the live flags.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(true);
    expect(session.activeRecordingId).toBe(res.body['id']);
    const recording = await h.prisma.vmRecording.findFirstOrThrow({
      where: { id: res.body['id'] as string },
    });
    expect(recording.status).toBe('ACTIVE');

    // The indicator delta was broadcast to the room (recordingActive:true).
    const broadcast = realtime.recordingStates.filter(
      (s) => s.meetingId === host.meeting.id && s.delta.recordingActive,
    );
    expect(broadcast.length).toBeGreaterThan(0);
    expect(broadcast[broadcast.length - 1]?.delta.activeRecordingId).toBe(res.body['id']);

    // recording.started + recording.consent_decision (ALLOWED) recorded + lifecycle rows.
    const started = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.started',
      targetId: session.id,
    });
    expect(started.length).toBe(1);
    const consent = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.consent_decision',
      targetId: session.id,
    });
    expect(consent.length).toBeGreaterThan(0);
    const lifecycle = await h.prisma.recordingLifecycleEvent.findMany({
      where: { recordingId: recording.id },
    });
    const types = lifecycle.map((e) => e.eventType);
    expect(types).toContain('STARTED');
    expect(types).toContain('CONSENT_GATE_DECISION');
  });

  it('a second start while ACTIVE → 409 RECORDING_ALREADY_ACTIVE (one-active guard)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    expect((await startRecording(h, host.hostToken, host.meeting.id)).status).toBe(200);
    const dup = await startRecording(h, host.hostToken, host.meeting.id);
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('RECORDING_ALREADY_ACTIVE');
    // Still exactly one ACTIVE recording.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const active = await h.prisma.vmRecording.count({
      where: { mediaSessionId: session.id, status: 'ACTIVE' },
    });
    expect(active).toBe(1);
  });

  it('stop → FINALIZED + contentHash + media stored encrypted + indicator clears + audit', async () => {
    realtime.recordingStates.length = 0;
    const host = await connectedHost(h, org, org.owner.accessToken);
    await joinParticipant(h, host.meeting, 'Client2');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    const stop = await stopRecording(h, host.hostToken, host.meeting.id);
    expect(stop.status).toBe(200);
    expect(stop.body['status']).toBe('FINALIZED');
    expect(stop.body['stopReason']).toBe('HOST_STOPPED');
    expect(stop.body['contentHash']).toBeTruthy();
    expect(stop.body['durationMs']).toBeGreaterThan(0);
    expect(stop.body['sizeBytes']).toBeGreaterThan(0);

    const recording = await h.prisma.vmRecording.findFirstOrThrow({
      where: { id: recordingId },
    });
    expect(recording.status).toBe('FINALIZED');
    expect(recording.storageKey).toBeTruthy();
    expect(recording.storageBackend).toBe('filesystem');
    expect(recording.contentHash).toBeTruthy();

    // The on-disk file is ENCRYPTED (not the plaintext stand-in bytes).
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const path = join(
      process.env['RECORDING_STORAGE_DIR'] as string,
      recording.storageKey as string,
    );
    const raw = await readFile(path);
    const plaintext = `videomeet-recording:egress_${recordingId}`;
    expect(raw.toString('utf8')).not.toContain('videomeet-recording');
    expect(raw.length).toBeGreaterThan(plaintext.length); // IV + tag + ciphertext

    // recordingActive cleared + the indicator-clear broadcast.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(false);
    expect(session.activeRecordingId).toBeNull();
    const cleared = realtime.recordingStates.filter(
      (s) => s.meetingId === host.meeting.id && !s.delta.recordingActive,
    );
    expect(cleared.length).toBeGreaterThan(0);

    // recording.stopped + recording.finalized (carrying contentHash) recorded.
    const finalized = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.finalized',
      targetId: recordingId,
    });
    expect(finalized.length).toBe(1);
    expect((finalized[0]?.newValue as Record<string, unknown>)['contentHash']).toBe(
      recording.contentHash,
    );
    const lifecycle = await h.prisma.recordingLifecycleEvent.findMany({
      where: { recordingId, eventType: 'FINALIZED' },
    });
    expect(lifecycle[0]?.contentHash).toBe(recording.contentHash);
  });

  it('a duplicate stop on a FINALIZED recording is an idempotent no-op; stop with none active → 409', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    // Duplicate stop → idempotent no-op returning current state.
    const dup = await stopRecording(h, host.hostToken, host.meeting.id);
    expect(dup.status).toBe(200);
    expect(dup.body['status']).toBe('FINALIZED');

    // A fresh session with no recording → 409 RECORDING_NOT_ACTIVE.
    const other = await connectedHost(h, org, org.owner.accessToken);
    const none = await stopRecording(h, other.hostToken, other.meeting.id);
    expect(none.status).toBe(409);
    expect(none.body['code']).toBe('RECORDING_NOT_ACTIVE');
  });

  it('start→stop→start yields a SECOND distinct recording with segmentSequence:1', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const first = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const second = await startRecording(h, host.hostToken, host.meeting.id);
    expect(second.status).toBe(200);
    expect(second.body['id']).not.toBe(first.body['id']);
    expect(second.body['segmentSequence']).toBe(1);
    await stopRecording(h, host.hostToken, host.meeting.id);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const all = await h.prisma.vmRecording.findMany({
      where: { mediaSessionId: session.id },
      orderBy: { segmentSequence: 'asc' },
    });
    expect(all.length).toBe(2);
    expect(all.map((r) => r.segmentSequence)).toEqual([0, 1]);
  });

  it('a mid-recording joiner reads recordingActive=true + the consentNoticeKey', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const joiner = await joinParticipant(h, host.meeting, 'LateJoiner');

    const state = await getRecordingState(h, joiner.sessionToken, host.meeting.id);
    expect(state.status).toBe(200);
    expect(state.body['recordingActive']).toBe(true);
    expect(state.body['activeRecordingId']).toBe(start.body['id']);
    expect(state.body['consentNoticeKey']).toBe('session.recording.consent.generic');
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('a start on a terminal/inactive parent session → 409 MEDIA_SESSION_NOT_ACTIVE', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    await h.prisma.mediaSession.update({
      where: { id: session.id },
      data: { endedAt: new Date() },
    });
    const res = await startRecording(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('MEDIA_SESSION_NOT_ACTIVE');
  });
});
