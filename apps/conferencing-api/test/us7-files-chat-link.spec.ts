/**
 * T044/T045 — CRITICAL PATH (SC-009, FR-028/FR-029): the real FilesFileLinkAdapter
 * (drop-in for 006's UnavailableFileLinkAdapter). For the SAME fileRef: a granted
 * viewer → {renderable:true, accessible:true}; a non-granted / revoked / expired /
 * quarantined / cross-tenant viewer → accessible:false; renderable is ALWAYS true. The
 * decision is made HERE by the file owner via the shared authorizer; chat is unchanged.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FILE_LINK_PORT } from '../src/chat/file-link.port.js';
import { FilesFileLinkAdapter } from '../src/files/files-file-link.adapter.js';
import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  grantFile,
  revokeFileGrant,
  setNextScanResult,
  uploadFile,
} from './files-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

async function guestIdOf(h: Harness, orgId: string, displayName: string): Promise<string> {
  const guest = await h.prisma.guestIdentity.findFirstOrThrow({
    where: { organizationId: orgId, displayName },
    orderBy: { createdAt: 'desc' },
  });
  return guest.id;
}

describe('US7 — chat file-link resolves real per-viewer access (T044/T045, SC-009)', () => {
  let h: Harness;
  let org: TestOrg;
  let adapter: FilesFileLinkAdapter;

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
    adapter = h.app.get(FilesFileLinkAdapter);
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it('the ChatModule FILE_LINK_PORT binding is the real FilesFileLinkAdapter (the repoint)', () => {
    const bound = h.app.get(FILE_LINK_PORT);
    expect(bound).toBeInstanceOf(FilesFileLinkAdapter);
  });

  it('a fileRef that resolves to no file → { renderable:true, accessible:false }', async () => {
    const res = await adapter.resolveAccess('00000000-0000-0000-0000-000000000000', 'acct:x');
    expect(res).toEqual({ renderable: true, accessible: false });
  });

  it('a granted viewer → accessible:true; a non-granted viewer → accessible:false (same ref)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const grantedP = await joinParticipant(h, host.meeting, 'ChatGranted');
    const grantedGuest = await guestIdOf(h, org.orgId, 'ChatGranted');
    await joinParticipant(h, host.meeting, 'ChatStranger');
    const strangerGuest = await guestIdOf(h, org.orgId, 'ChatStranger');
    void grantedP;
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: grantedGuest,
      capability: 'VIEW',
    });

    const granted = await adapter.resolveAccess(fileId, `guest:${grantedGuest}`);
    expect(granted).toEqual({ renderable: true, accessible: true });
    const stranger = await adapter.resolveAccess(fileId, `guest:${strangerGuest}`);
    expect(stranger).toEqual({ renderable: true, accessible: false });
  });

  it('a revoked viewer → accessible:false (tracks the file state, decided here not by chat)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const p = await joinParticipant(h, host.meeting, 'ChatRevoke');
    void p;
    const guestId = await guestIdOf(h, org.orgId, 'ChatRevoke');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const grant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    expect((await adapter.resolveAccess(fileId, `guest:${guestId}`)).accessible).toBe(true);
    await revokeFileGrant(h, host.hostToken, host.meeting.id, fileId, grant.body['id'] as string);
    expect((await adapter.resolveAccess(fileId, `guest:${guestId}`)).accessible).toBe(false);
  });

  it('a quarantined file → accessible:false even for a grant-holder', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const p = await joinParticipant(h, host.meeting, 'ChatQuar');
    void p;
    const guestId = await guestIdOf(h, org.orgId, 'ChatQuar');
    setNextScanResult('FAILED');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'FAILED',
    });
    await h.prisma.fileAccessGrant.create({
      data: {
        organizationId: org.orgId,
        fileId,
        subjectType: 'USER',
        subjectGuestId: guestId,
        capability: 'VIEW',
        grantedByActorType: 'ACCOUNT',
        grantedByAccountId: org.owner.accountId,
        correlationId: 'test',
      },
    });
    expect((await adapter.resolveAccess(fileId, `guest:${guestId}`)).accessible).toBe(false);
    setNextScanResult('PASSED');
  });

  it('a cross-tenant viewer → accessible:false (tenant isolation)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    // A guest from ANOTHER org.
    const orgB = await createOrgWithOwner(h);
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    const pB = await joinParticipant(h, hostB.meeting, 'OtherOrgViewer');
    void pB;
    const guestB = await guestIdOf(h, orgB.orgId, 'OtherOrgViewer');
    const res = await adapter.resolveAccess(fileId, `guest:${guestB}`);
    expect(res).toEqual({ renderable: true, accessible: false });
  });
});
