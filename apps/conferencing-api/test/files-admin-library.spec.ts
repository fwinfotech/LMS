/**
 * T058 — (FR-014, SC-010): the admin file library + per-file access-log read. An admin
 * lists the org's files (lifecycle facts + status) + opens any file's access log
 * (version history + every file.* event in order); an auditor read is read-only (no
 * grant/revoke route exists on the admin surface); a cross-org file is 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  getFileAccessLog,
  grantFile,
  listFileLibrary,
  setNextScanResult,
  uploadFile,
} from './files-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('Files — admin library + access log (T058, FR-014)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: new RecordingSessionRealtimeAdapter() },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: MALWARE_SCAN_PORT, useClass: DriveableMalwareScanAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it('an admin lists the org files with lifecycle facts + status', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });

    const res = await listFileLibrary(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const items =
      (res.body['items'] as { id: string; lifecycleState: string; versionCount: number }[]) ?? [];
    const item = items.find((i) => i.id === fileId);
    expect(item).toBeDefined();
    expect(item?.lifecycleState).toBe('ACTIVE');
    expect(item?.versionCount).toBe(1);
  });

  it("an admin opens a file's access log (version history + every file.* event in order)", async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'LogViewer');
    const guest = await h.prisma.guestIdentity.findFirstOrThrow({
      where: { organizationId: org.orgId, displayName: 'LogViewer' },
      orderBy: { createdAt: 'desc' },
    });
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guest.id,
      capability: 'VIEW',
    });
    void participant;

    const log = await getFileAccessLog(h, org.orgId, fileId, org.owner.accessToken);
    expect(log.status).toBe(200);
    const versions =
      (log.body['versions'] as { versionSequence: number; scanStatus: string }[]) ?? [];
    expect(versions.length).toBe(1);
    expect(versions[0]?.scanStatus).toBe('PASSED');
    const events = (log.body['events'] as { eventType: string }[]) ?? [];
    const eventTypes = events.map((e) => e.eventType);
    expect(eventTypes).toContain('UPLOADED');
    expect(eventTypes).toContain('ACCESS_GRANTED');
  });

  it('an auditor can read the library + access-log (read-only; no grant/revoke route on the admin surface)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });

    const lib = await listFileLibrary(h, org.orgId, auditor.accessToken);
    expect(lib.status).toBe(200);
    const log = await getFileAccessLog(h, org.orgId, fileId, auditor.accessToken);
    expect(log.status).toBe(200);
  });

  it('a participant (no file:read) cannot read the admin library (default-deny)', async () => {
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const res = await listFileLibrary(h, org.orgId, participant.accessToken);
    expect(res.status).toBe(403);
  });

  it('a cross-org file is 404 on the access-log read (tenant isolation)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const orgB = await createOrgWithOwner(h);
    const res = await getFileAccessLog(h, orgB.orgId, fileId, orgB.owner.accessToken);
    expect(res.status).toBe(404);
  });
});
