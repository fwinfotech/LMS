/**
 * Feature 030 — US2, THE CORE INVARIANT (SC-001, FR-003): a privileged interval
 * [t0,t1] is NEVER present in the served recording manifest. The manifest is the
 * recording's captured span MINUS every overlapping privileged span. This drives the
 * full HTTP path: host records → marks a privilege interval mid-recording → closes it →
 * stops recording (finalize) → reads the manifest → the privileged span is provably
 * absent. Also: a still-OPEN interval at read time excludes FAIL-CLOSED to the end.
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
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  connectedHost,
} from './media-helpers.js';
import { startRecording, stopRecording } from './recording-helpers.js';
import {
  getManifest,
  markPrivilegeStart,
  markPrivilegeStop,
} from './privilege-helpers.js';

/** A manifest segment's [start,end] ms tuple. */
function seg(s: { startedAt: string; endedAt: string }): [number, number] {
  return [new Date(s.startedAt).getTime(), new Date(s.endedAt).getTime()];
}

describe('US2 — privilege manifest exclusion: the INVARIANT (T024, SC-001)', () => {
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

  it('a privileged interval is provably ABSENT from the served manifest (US2)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    // Mark a privilege interval DURING the recording (host = counsel).
    const open = await markPrivilegeStart(h, host.hostToken, host.meeting.id, {
      label: 'privilege.attorney_client',
      reason: 'consult',
    });
    expect(open.status).toBe(200);
    const interval = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: open.body['id'] as string },
    });
    await new Promise((r) => setTimeout(r, 5));
    const close = await markPrivilegeStop(h, host.hostToken, host.meeting.id);
    expect(close.status).toBe(200);
    const closed = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: interval.id },
    });
    expect(closed.endedAt).not.toBeNull();

    // Stop the recording → FINALIZED with a captured [startedAt, stoppedAt] span.
    const stop = await stopRecording(h, host.hostToken, host.meeting.id);
    expect(stop.status).toBe(200);

    // The served manifest EXCLUDES the privileged span.
    const manifest = await getManifest(h, host.hostToken, recordingId);
    expect(manifest.status).toBe(200);
    expect(manifest.body['hasPrivilegedExclusion']).toBe(true);
    const segments = manifest.body['segments'] as { startedAt: string; endedAt: string }[];

    const pStart = closed.startedAt.getTime();
    const pEnd = (closed.endedAt as Date).getTime();
    // THE INVARIANT: no segment overlaps [pStart, pEnd).
    for (const s of segments) {
      const [segS, segE] = seg(s);
      expect(segS < pEnd && pStart < segE).toBe(false);
    }
  });

  it('FAIL-CLOSED: an OPEN interval at read time excludes from its start to the recording END', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    await new Promise((r) => setTimeout(r, 5));
    const open = await markPrivilegeStart(h, host.hostToken, host.meeting.id);
    expect(open.status).toBe(200);
    const interval = await h.prisma.recordingPrivilegeInterval.findUniqueOrThrow({
      where: { id: open.body['id'] as string },
    });
    expect(interval.endedAt).toBeNull(); // still OPEN — NOT closed before finalize

    // Stop recording WITHOUT closing the interval → it is OPEN at manifest read.
    await stopRecording(h, host.hostToken, host.meeting.id);

    const manifest = await getManifest(h, host.hostToken, recordingId);
    expect(manifest.status).toBe(200);
    expect(manifest.body['hasPrivilegedExclusion']).toBe(true);
    const segments = manifest.body['segments'] as { startedAt: string; endedAt: string }[];
    const capturedEnd = new Date(manifest.body['capturedEndedAt'] as string).getTime();
    const pStart = interval.startedAt.getTime();

    // No discoverable segment extends past the OPEN interval's start (fail-closed to end).
    for (const s of segments) {
      const [, segE] = seg(s);
      expect(segE).toBeLessThanOrEqual(pStart + 1); // tolerate sub-ms boundary
    }
    expect(capturedEnd).toBeGreaterThan(pStart);
  });

  it('NO privilege → the manifest is the full captured span (non-weakening default)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    await stopRecording(h, host.hostToken, host.meeting.id);

    const manifest = await getManifest(h, host.hostToken, recordingId);
    expect(manifest.status).toBe(200);
    expect(manifest.body['hasPrivilegedExclusion']).toBe(false);
    const segments = manifest.body['segments'] as { startedAt: string; endedAt: string }[];
    expect(segments.length).toBe(1);
    expect(segments[0]?.startedAt).toBe(manifest.body['capturedStartedAt']);
    expect(segments[0]?.endedAt).toBe(manifest.body['capturedEndedAt']);
  });
});
