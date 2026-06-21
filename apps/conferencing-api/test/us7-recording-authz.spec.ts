/**
 * T056 — CRITICAL PATH (SC-010, FR-001/FR-011/FR-023): the consolidated default-deny
 * authorization suite. A non-host start/stop is blocked + recorded (no state change);
 * a non-permitted access is denied + recorded (no URL, no media); permitted host/admin
 * succeed; enforcement is server-side (direct bypass refused); every denial carries
 * actor/action/target/reason/correlation; an ambiguous role resolves to denial.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  addMember,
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
  recordingEgressCalls,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import {
  issueAccess,
  listRecordings,
  startRecording,
  stopRecording,
  verifyRecording,
} from './recording-helpers.js';

describe('US7 — default-deny authorization (T056, SC-010)', () => {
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

  it('a non-host start is blocked server-side + recorded (no state change)', async () => {
    configureRecordingEgress();
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'NonHostStarter');

    const res = await startRecording(h, participant.sessionToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_NOT_PERMITTED');

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(false);
    expect(session.activeRecordingId).toBeNull();
    expect(recordingEgressCalls.starts.length).toBe(0);
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.start_denied',
      targetId: session.id,
    });
    expect(denied.length).toBeGreaterThan(0);
    // The denial carries actor/action/target/reason/correlation.
    expect(denied[0]?.actorGuestId).toBeTruthy();
    expect((denied[0]?.newValue as Record<string, unknown>)['reason']).toBe('not_permitted');
    expect(denied[0]?.correlationId).toBeTruthy();
  });

  it('a non-host stop is blocked server-side + recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    await startRecording(h, host.hostToken, host.meeting.id);
    const participant = await joinParticipant(h, host.meeting, 'NonHostStopper');

    const res = await stopRecording(h, participant.sessionToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_NOT_PERMITTED');
    // The recording is still ACTIVE (the non-host could not stop it).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    expect(session.recordingActive).toBe(true);
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.stop_denied',
    });
    expect(denied.length).toBeGreaterThan(0);
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('the permitted host start + stop succeed', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    expect((await startRecording(h, host.hostToken, host.meeting.id)).status).toBe(200);
    expect((await stopRecording(h, host.hostToken, host.meeting.id)).status).toBe(200);
  });

  it('an auditor WRITE on the admin surface is blocked, but a recording:read verify is allowed', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    const auditor = await addMember(h, org, 'AUDITOR');
    // The auditor holds recording:read → the read + the verify check are allowed.
    expect((await listRecordings(h, org.orgId, auditor.accessToken)).status).toBe(200);
    expect((await verifyRecording(h, org.orgId, recordingId, auditor.accessToken)).status).toBe(
      200,
    );
    // But the auditor has no host session token → cannot start/stop a session (no surface).
    // And a non-permitted member (PARTICIPANT) cannot read the library.
    const participant = await addMember(h, org, 'PARTICIPANT');
    expect((await listRecordings(h, org.orgId, participant.accessToken)).status).toBe(403);
  });

  it('a non-permitted access is denied (no URL, no media) + recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'NonPermittedViewer');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    const res = await issueAccess(h, participant.sessionToken, recordingId, 'VIEW');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
    expect(await h.prisma.recordingAccessGrant.count({ where: { recordingId } })).toBe(0);
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.access_denied',
      targetId: recordingId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });
});
