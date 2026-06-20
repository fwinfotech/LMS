/**
 * Feature 030 — FR-008 (SC): tenant isolation. Every row is organizationId-scoped; a
 * cross-org read is NOT_FOUND. Org B's host cannot mark privilege / seal on org A's
 * meeting (the token's org claim never matches), and org B's admin cannot read org A's
 * recording manifest (a cross-org recording is 404 by construction).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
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
  sealSession,
} from './privilege-helpers.js';

describe('Privilege tenant isolation (T030, FR-008)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B's host token cannot mark privilege on org A's meeting (404)", async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    await startRecording(h, hostA.hostToken, hostA.meeting.id);

    // Org B's host token presented against org A's meeting id → NOT_FOUND.
    const res = await markPrivilegeStart(h, hostB.hostToken, hostA.meeting.id);
    expect(res.status).toBe(404);
  });

  it("org B's admin cannot read org A's recording manifest (cross-org → 404)", async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const start = await startRecording(h, hostA.hostToken, hostA.meeting.id);
    const recordingId = start.body['id'] as string;
    await stopRecording(h, hostA.hostToken, hostA.meeting.id);

    const adminB = await addMember(h, orgB, 'ADMIN');
    const res = await getManifest(h, adminB.accessToken, recordingId);
    expect(res.status).toBe(404);
  });

  it("org B's host cannot seal org A's session (404)", async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    void hostA;
    const res = await sealSession(h, hostB.hostToken, hostA.meeting.id);
    expect(res.status).toBe(404);
  });
});
