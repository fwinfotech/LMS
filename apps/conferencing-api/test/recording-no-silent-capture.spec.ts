/**
 * T025 — CRITICAL PATH [no-silent-capture by construction] (SC-001, FR-002): there
 * is no code path that sets recordingActive=true / starts egress without the SAME
 * committed transition broadcasting the indicator. While recording, EVERY admitted
 * participant (host AND non-host) reads recordingActive:true — the indicator is
 * never suppressed/role-hidden; on stop it clears for all in the same transition.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  joinParticipant,
  recordingEgressCalls,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import { getRecordingState, startRecording, stopRecording } from './recording-helpers.js';

describe('recording — no silent capture by construction (T025, SC-001/FR-002)', () => {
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

  it('the egress start and the indicator broadcast are the SAME committed transition', async () => {
    realtime.recordingStates.length = 0;
    configureRecordingEgress();
    const host = await connectedHost(h, org, org.owner.accessToken);

    const start = await startRecording(h, host.hostToken, host.meeting.id);
    expect(start.status).toBe(200);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    // recordingActive was flipped true.
    expect(session.recordingActive).toBe(true);
    // egress was started for this recording.
    expect(recordingEgressCalls.starts.some((s) => s.recordingId === start.body['id'])).toBe(true);
    // AND the indicator was broadcast (the same transition) — never one without the other.
    const onDeltas = realtime.recordingStates.filter(
      (s) => s.meetingId === host.meeting.id && s.delta.recordingActive,
    );
    expect(onDeltas.length).toBeGreaterThan(0);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('the indicator is NEVER suppressed/role-hidden — host AND non-host both read recordingActive:true', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'NonHost');
    await startRecording(h, host.hostToken, host.meeting.id);

    const hostState = await getRecordingState(h, host.hostToken, host.meeting.id);
    const participantState = await getRecordingState(h, participant.sessionToken, host.meeting.id);
    expect(hostState.body['recordingActive']).toBe(true);
    expect(participantState.body['recordingActive']).toBe(true);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('on stop the indicator clears for all in the same committed transition', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'NonHost2');
    await startRecording(h, host.hostToken, host.meeting.id);
    realtime.recordingStates.length = 0;

    await stopRecording(h, host.hostToken, host.meeting.id);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(false);
    const cleared = realtime.recordingStates.filter(
      (s) => s.meetingId === host.meeting.id && !s.delta.recordingActive,
    );
    expect(cleared.length).toBeGreaterThan(0);
    // Both participants now read recordingActive:false.
    expect(
      (await getRecordingState(h, host.hostToken, host.meeting.id)).body['recordingActive'],
    ).toBe(false);
    expect(
      (await getRecordingState(h, participant.sessionToken, host.meeting.id)).body[
        'recordingActive'
      ],
    ).toBe(false);
  });
});
