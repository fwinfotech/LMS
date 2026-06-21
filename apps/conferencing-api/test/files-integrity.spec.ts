/**
 * T054 — CRITICAL PATH (SC-012, FR-018): integrity-mismatch-on-serve = unreadable. A
 * stored-bytes/contentHash mismatch (storage-layer corruption/tamper) is treated as
 * UNREADABLE (422 FILE_UNREADABLE), NOT served as corrupt bytes; the mismatch is
 * flagged + recorded. An unaltered file serves normally (the positive control).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  fetchContent,
  grantFile,
  issueFileAccess,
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

describe('Files — integrity-mismatch-on-serve = unreadable (T054, SC-012)', () => {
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

  it('an unaltered file serves normally + stamps integrityVerifiedAt (positive control)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'IntactViewer');
    const guestId = await guestIdOf(h, org.orgId, 'IntactViewer');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'intact-bytes',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    const content = await fetchContent(h, fileId, tokenOf(access.body['accessUrl'] as string));
    expect(content.status).toBe(200);
    expect(content.body).toBe('intact-bytes');
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    expect(version.integrityVerifiedAt).not.toBeNull();
  });

  it('a corrupted stored blob serves as 422 FILE_UNREADABLE + flags + records the mismatch', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'TamperViewer');
    const guestId = await guestIdOf(h, org.orgId, 'TamperViewer');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'authentic',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });

    // Mutate the stored encrypted bytes on disk (simulate a storage corruption/tamper).
    const path = join(process.cwd(), '.files', version.storageKey as string);
    await writeFile(path, Buffer.from('this-is-garbage-not-the-ciphertext'));

    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    const content = await fetchContent(h, fileId, tokenOf(access.body['accessUrl'] as string));
    expect(content.status).toBe(422);

    // The version is flagged integrityMismatch + the event recorded.
    const after = await h.prisma.fileVersion.findFirstOrThrow({ where: { id: version.id } });
    expect(after.integrityMismatch).toBe(true);
    const mismatch = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.integrity_mismatch',
      targetId: fileId,
    });
    expect(mismatch.length).toBeGreaterThanOrEqual(1);
  });
});
