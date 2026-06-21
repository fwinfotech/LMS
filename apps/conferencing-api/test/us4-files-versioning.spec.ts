/**
 * T050 — (SC-006, FR-017/FR-018/FR-019): versioned uploads preserve history. A new
 * version preserves prior versions (retrievable by an authorized actor), the current
 * version is served by default, the change is recorded, each version has its own
 * integrity hash + scan result, and an existing grant continues to apply across
 * versions (no silent loss/widen).
 */
import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  authorizeNewVersion,
  DriveableMalwareScanAdapter,
  fetchContent,
  finalizeUpload,
  grantFile,
  issueFileAccess,
  putUpload,
  setNextScanResult,
  uploadFile,
} from './files-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

function tokenOf(accessUrl: string): string {
  return decodeURIComponent(accessUrl.split('token=')[1] ?? '');
}

async function guestIdOf(h: Harness, orgId: string, displayName: string): Promise<string> {
  const guest = await h.prisma.guestIdentity.findFirstOrThrow({
    where: { organizationId: orgId, displayName },
    orderBy: { createdAt: 'desc' },
  });
  return guest.id;
}

describe('US4 — versioning preserves history (T050, SC-006)', () => {
  let h: Harness;
  let org: TestOrg;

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
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it('US4-AS1..AS5: a new version preserves v1, becomes current, records the change, own hash/scan; grant continuity', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'VersionViewer');
    const guestId = await guestIdOf(h, org.orgId, 'VersionViewer');

    // v1 (PASSED + ACTIVE), grant the participant DOWNLOAD.
    setNextScanResult('PASSED');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'version-one',
      scanResult: 'PASSED',
    });
    const v1 = await h.prisma.fileVersion.findFirstOrThrow({
      where: { fileId, versionSequence: 1 },
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });

    // v2 (PASSED) via versions/authorize.
    const auth = await authorizeNewVersion(h, host.hostToken, host.meeting.id, fileId, {
      declaredSize: 11,
    });
    expect(auth.body['versionSequence']).toBe(2);
    await putUpload(h, auth.body['uploadUrl'] as string, 'version-two');
    setNextScanResult('PASSED');
    const authRow = await h.prisma.fileUploadAuthorization.findFirstOrThrow({
      where: { fileId, versionSequence: 2 },
    });
    const finalize = await finalizeUpload(h, host.hostToken, host.meeting.id, fileId, authRow.id);
    expect(finalize.status).toBe(200);

    // US4-AS3: the current version is now v2 (served by default).
    const file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    const v2 = await h.prisma.fileVersion.findFirstOrThrow({
      where: { fileId, versionSequence: 2 },
    });
    expect(file.currentVersionId).toBe(v2.id);

    // US4-AS2: file.version_added recorded; v2 has its OWN contentHash (≠ v1) + own scan.
    const versionAdded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.version_added',
      targetId: fileId,
    });
    expect(versionAdded.length).toBe(1);
    expect(v2.contentHash).toBe(
      createHash('sha256').update(Buffer.from('version-two')).digest('hex'),
    );
    expect(v2.contentHash).not.toBe(v1.contentHash);
    expect(v2.scanStatus).toBe('PASSED');

    // US4-AS4: the grant continues to apply — the participant downloads v2 by default.
    const accessDefault = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    const defaultContent = await fetchContent(
      h,
      fileId,
      tokenOf(accessDefault.body['accessUrl'] as string),
    );
    expect(defaultContent.status).toBe(200);
    expect(defaultContent.body).toBe('version-two');

    // US4-AS1: v1 remains RETRIEVABLE by an authorized actor (explicit versionId).
    const accessV1 = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD', v1.id);
    const v1Content = await fetchContent(h, fileId, tokenOf(accessV1.body['accessUrl'] as string));
    expect(v1Content.status).toBe(200);
    expect(v1Content.body).toBe('version-one');
  });

  it('US4-AS4: a VIEW-only grant still cannot download v2 (no silent widen)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const viewer = await joinParticipant(h, host.meeting, 'ViewOnlyV2');
    const guestId = await guestIdOf(h, org.orgId, 'ViewOnlyV2');
    setNextScanResult('PASSED');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'v1',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    const auth = await authorizeNewVersion(h, host.hostToken, host.meeting.id, fileId, {
      declaredSize: 2,
    });
    await putUpload(h, auth.body['uploadUrl'] as string, 'v2');
    setNextScanResult('PASSED');
    const authRow = await h.prisma.fileUploadAuthorization.findFirstOrThrow({
      where: { fileId, versionSequence: 2 },
    });
    await finalizeUpload(h, host.hostToken, host.meeting.id, fileId, authRow.id);

    const download = await issueFileAccess(h, viewer.sessionToken, fileId, 'DOWNLOAD');
    expect(download.status).toBe(403); // VIEW grant cannot download the new version
    const view = await issueFileAccess(h, viewer.sessionToken, fileId, 'VIEW');
    expect(view.status).toBe(200); // VIEW still works
  });
});
