/**
 * T061 — the 004→008 stub→real replacement proof (analogous to 004 replacing 003's
 * droppedAt stub). With a recording ACTIVE in a room, the 005 ShareRecordingPort and
 * the 007 RecordingInheritancePort now read the REAL live recordingActive (not the
 * `false` stub). Stop → both read false. The CONSENT half of the 005/007 seams is
 * unchanged (still 012's, safe default).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  SHARE_RECORDING_PORT,
  type ShareRecordingPort,
} from '../src/media/share-recording.port.js';
import {
  RECORDING_INHERITANCE_PORT,
  type RecordingInheritancePort,
} from '../src/breakout/recording-inheritance.port.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  connectedHost,
} from './media-helpers.js';
import { startRecording, stopRecording } from './recording-helpers.js';

describe('recording owned-seam replacement (T061)', () => {
  let h: Harness;
  let org: TestOrg;
  let sharePort: ShareRecordingPort;
  let inheritancePort: RecordingInheritancePort;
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
    sharePort = h.app.get<ShareRecordingPort>(SHARE_RECORDING_PORT);
    inheritancePort = h.app.get<RecordingInheritancePort>(RECORDING_INHERITANCE_PORT);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the 005 + 007 recording reads return the REAL live recordingActive (true while recording)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    // Before recording → false (the safe default still holds when not recording).
    expect((await sharePort.recordingStateFor(host.meeting.id)).recordingActive).toBe(false);
    expect((await inheritancePort.recordingStateFor(host.meeting.id)).recordingActive).toBe(false);

    await startRecording(h, host.hostToken, host.meeting.id);

    // While recording → the REAL true (the stub→real replacement).
    const shareState = await sharePort.recordingStateFor(host.meeting.id);
    expect(shareState.recordingActive).toBe(true);
    expect((await inheritancePort.recordingStateFor(host.meeting.id)).recordingActive).toBe(true);

    // The CONSENT half is unchanged (still 012's safe default).
    expect(shareState.sharingGatedOnConsent).toBe(false);

    await stopRecording(h, host.hostToken, host.meeting.id);
    // After stop → both read false again.
    expect((await sharePort.recordingStateFor(host.meeting.id)).recordingActive).toBe(false);
    expect((await inheritancePort.recordingStateFor(host.meeting.id)).recordingActive).toBe(false);
  });
});
