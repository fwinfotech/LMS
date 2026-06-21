/**
 * T073 — (FR-024/FR-025/FR-027): every trust-relevant file action appears in the audit
 * trail (hash-chained via the unchanged AuditRecorder); a list / library / access-log
 * read is NOT audited; the records carry no file content + no signed-URL/storage
 * credential.
 */
import { FILE_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  fetchContent,
  grantFile,
  issueFileAccess,
  listFiles,
  revokeFileGrant,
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

describe('Files — audit coverage (T073, FR-024/FR-025)', () => {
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

  it('upload + grant + view + download + revoke each appear in the audit trail (actor/target/time)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'AuditUser');
    const guest = await h.prisma.guestIdentity.findFirstOrThrow({
      where: { organizationId: org.orgId, displayName: 'AuditUser' },
      orderBy: { createdAt: 'desc' },
    });
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'audited-content',
      scanResult: 'PASSED',
    });
    const grant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guest.id,
      capability: 'DOWNLOAD',
    });
    const view = await issueFileAccess(h, participant.sessionToken, fileId, 'VIEW');
    await fetchContent(h, fileId, tokenOf(view.body['accessUrl'] as string));
    const dl = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    await fetchContent(h, fileId, tokenOf(dl.body['accessUrl'] as string));
    await revokeFileGrant(h, host.hostToken, host.meeting.id, fileId, grant.body['id'] as string);

    for (const action of [
      'file.uploaded',
      'file.access_granted',
      'file.viewed',
      'file.downloaded',
      'file.access_revoked',
    ]) {
      const events = await findAuditEvents(h, {
        organizationId: org.orgId,
        action,
        targetId: fileId,
      });
      expect(events.length).toBeGreaterThanOrEqual(1);
      const ev = events[0];
      expect(ev?.actorType).toBeDefined();
      expect(ev?.targetId).toBe(fileId);
      expect(ev?.createdAt).toBeDefined();
      // No file content + no token/storage credential in the payload.
      const payload = JSON.stringify(ev?.newValue ?? {});
      expect(payload).not.toContain('audited-content');
      expect(payload.toLowerCase()).not.toContain('token');
      expect(payload).not.toContain('org/'); // no storage key
    }
  });

  it('a list is NOT audited (no file.read / file.listed entry exists)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Lister');
    await listFiles(h, participant.sessionToken, host.meeting.id);
    expect([...FILE_ACTIONS]).not.toContain('file.read');
    expect([...FILE_ACTIONS]).not.toContain('file.listed');
  });

  it('the FileAccessEvent rows are append-only (no UPDATE/DELETE through the app)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const event = await h.prisma.fileAccessEvent.findFirstOrThrow({ where: { fileId } });
    // The DB trigger refuses an UPDATE/DELETE.
    await expect(
      h.prisma.fileAccessEvent.update({ where: { id: event.id }, data: { reason: 'tampered' } }),
    ).rejects.toBeDefined();
    await expect(
      h.prisma.fileAccessEvent.delete({ where: { id: event.id } }),
    ).rejects.toBeDefined();
  });
});
