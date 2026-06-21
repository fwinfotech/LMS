/**
 * Feature 030 — US1 (FR-001/FR-002): host-only privilege marking on a LIVE session. A
 * host opens an interval (mark-start) and closes it (mark-stop); a non-host attempt is
 * refused server-side (default-deny) + audited (privilege.mark_denied). At most ONE
 * interval is OPEN per session (the one-open guard → 409). Every mark pushes the
 * privilege indicator to the room (never silent).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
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
  joinParticipant,
} from './media-helpers.js';
import { startRecording, stopRecording } from './recording-helpers.js';
import {
  getPrivilegeState,
  markPrivilegeStart,
  markPrivilegeStop,
} from './privilege-helpers.js';

describe('US1 — host-only privilege marking (T023, FR-001/FR-002)', () => {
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

  it('a host opens + closes a privilege interval; the indicator broadcasts (never silent)', async () => {
    realtime.privilegeStates.length = 0;
    const host = await connectedHost(h, org, org.owner.accessToken);
    await startRecording(h, host.hostToken, host.meeting.id);

    const open = await markPrivilegeStart(h, host.hostToken, host.meeting.id, {
      label: 'privilege.attorney_client',
    });
    expect(open.status).toBe(200);
    expect(open.body['endedAt']).toBeNull();
    expect(open.body['label']).toBe('privilege.attorney_client');

    // The indicator broadcast to the room (privilegeOpen:true).
    const opened = realtime.privilegeStates.filter(
      (s) => s.meetingId === host.meeting.id && s.delta.privilegeOpen,
    );
    expect(opened.length).toBeGreaterThan(0);

    // MARKED_OPEN custody + privilege.marked audit.
    const events = await h.prisma.privilegeIntervalEvent.findMany({
      where: { intervalId: open.body['id'] as string },
    });
    expect(events.map((e) => e.eventType)).toContain('MARKED_OPEN');
    const audited = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'privilege.marked',
    });
    expect(audited.length).toBeGreaterThan(0);

    const close = await markPrivilegeStop(h, host.hostToken, host.meeting.id);
    expect(close.status).toBe(200);
    expect(close.body['endedAt']).not.toBeNull();
    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('a SECOND mark-start while one is OPEN → 409 PRIVILEGE_ALREADY_OPEN (one-open guard)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    expect((await markPrivilegeStart(h, host.hostToken, host.meeting.id)).status).toBe(200);
    const dup = await markPrivilegeStart(h, host.hostToken, host.meeting.id);
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('PRIVILEGE_ALREADY_OPEN');

    // Exactly one OPEN interval.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const open = await h.prisma.recordingPrivilegeInterval.count({
      where: { mediaSessionId: session.id, endedAt: null },
    });
    expect(open).toBe(1);
    await markPrivilegeStop(h, host.hostToken, host.meeting.id);
  });

  it('mark-stop with no OPEN interval → 409 PRIVILEGE_NOT_OPEN', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const res = await markPrivilegeStop(h, host.hostToken, host.meeting.id);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('PRIVILEGE_NOT_OPEN');
  });

  it('a NON-host (guest) mark attempt → 403 PRIVILEGE_NOT_PERMITTED + audited (default-deny)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const guest = await joinParticipant(h, host.meeting, 'Witness');
    const res = await markPrivilegeStart(h, guest.sessionToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PRIVILEGE_NOT_PERMITTED');

    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'privilege.mark_denied',
    });
    expect(denied.length).toBeGreaterThan(0);
    // No interval was created by the denied attempt.
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const count = await h.prisma.recordingPrivilegeInterval.count({
      where: { mediaSessionId: session.id, endedAt: null },
    });
    expect(count).toBe(0);
  });

  it('the privilege/seal state read drives the indicator on join (privilegeOpen/sealed)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    await markPrivilegeStart(h, host.hostToken, host.meeting.id);
    const state = await getPrivilegeState(h, host.hostToken, host.meeting.id);
    expect(state.status).toBe(200);
    expect(state.body['privilegeOpen']).toBe(true);
    expect(state.body['sealed']).toBe(false);
    await markPrivilegeStop(h, host.hostToken, host.meeting.id);
  });
});
