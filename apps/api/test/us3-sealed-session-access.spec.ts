/**
 * Feature 030 — US3 (SC-002, FR-005): a SEALED session's recording manifest/state read
 * is DEFAULT-DENY for non-host non-admin callers, and every access attempt is audited
 * (privilege.seal_access_denied + an ACCESS_DENIED custody row). The host seals; a
 * non-permitted caller is 403 + recorded; the host/admin read is permitted + recorded
 * ACCESS_GRANTED; unsealing restores access. Sealing is host-only (default-deny).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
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
  getManifest,
  sealSession,
  unsealSession,
} from './privilege-helpers.js';

describe('US3 — sealed-session default-deny + audited access (T025, SC-002)', () => {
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

  it('seal is host-only: a non-host (guest) seal attempt is 403 SEAL_NOT_PERMITTED', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const guest = await joinParticipant(h, host.meeting, 'Witness');
    const res = await sealSession(h, guest.sessionToken, host.meeting.id);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('SEAL_NOT_PERMITTED');
  });

  it('a sealed session manifest read by a non-permitted (guest) caller → 403 + ACCESS_DENIED audited', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const guest = await joinParticipant(h, host.meeting, 'Client');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    const seal = await sealSession(h, host.hostToken, host.meeting.id, 'in_camera');
    expect(seal.status).toBe(200);
    expect(seal.body['status']).toBe('SEALED');

    // A guest (non-host, non-admin) reading the sealed manifest → default-deny.
    const denied = await getManifest(h, guest.sessionToken, recordingId);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('SEALED_SESSION_ACCESS_DENIED');

    // The denial is audited (privilege.seal_access_denied) + an ACCESS_DENIED custody row.
    const audited = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'privilege.seal_access_denied',
    });
    expect(audited.length).toBeGreaterThan(0);
    const sealedRow = await h.prisma.sealedSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const accessEvents = await h.prisma.sealedSessionAccessEvent.findMany({
      where: { sealedSessionId: sealedRow.id, eventType: 'ACCESS_DENIED' },
    });
    expect(accessEvents.length).toBeGreaterThan(0);

    await stopRecording(h, host.hostToken, host.meeting.id);
  });

  it('the HOST may read a sealed manifest (ACCESS_GRANTED recorded); unseal restores guest access', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const guest = await joinParticipant(h, host.meeting, 'Client2');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    await stopRecording(h, host.hostToken, host.meeting.id);

    await sealSession(h, host.hostToken, host.meeting.id);

    // Host read is permitted + recorded ACCESS_GRANTED.
    const hostRead = await getManifest(h, host.hostToken, recordingId);
    expect(hostRead.status).toBe(200);
    const sealedRow = await h.prisma.sealedSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const granted = await h.prisma.sealedSessionAccessEvent.findMany({
      where: { sealedSessionId: sealedRow.id, eventType: 'ACCESS_GRANTED' },
    });
    expect(granted.length).toBeGreaterThan(0);

    // While SEALED, a guest is still denied.
    const guestDenied = await getManifest(h, guest.sessionToken, recordingId);
    expect(guestDenied.status).toBe(403);

    // Unseal → access restored for the guest.
    const unseal = await unsealSession(h, host.hostToken, host.meeting.id);
    expect(unseal.status).toBe(200);
    expect(unseal.body['status']).toBe('UNSEALED');
    const guestAfter = await getManifest(h, guest.sessionToken, recordingId);
    expect(guestAfter.status).toBe(200);
  });

  it('an org ADMIN (member access token) may read a sealed manifest', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    await stopRecording(h, host.hostToken, host.meeting.id);
    await sealSession(h, host.hostToken, host.meeting.id);

    const admin = await addMember(h, org, 'ADMIN');
    const adminRead = await getManifest(h, admin.accessToken, recordingId);
    expect(adminRead.status).toBe(200);
  });
});
