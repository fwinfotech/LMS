/**
 * T052 — CRITICAL PATH (SC-007, FR-020/FR-021/FR-023): server-authoritative idempotent
 * retention/expiry deletion. A due file's encrypted blob is removed exactly once + the
 * file made inaccessible + recorded; a re-run/missed-tick neither double-deletes nor
 * resurrects; the server's decision governs (a client cannot keep a file alive).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FilesRetentionSweeper } from '../src/files/files-retention.sweeper.js';
import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  grantFile,
  issueFileAccess,
  listFiles,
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

async function guestIdOf(h: Harness, orgId: string, displayName: string): Promise<string> {
  const guest = await h.prisma.guestIdentity.findFirstOrThrow({
    where: { organizationId: orgId, displayName },
    orderBy: { createdAt: 'desc' },
  });
  return guest.id;
}

describe('US5 — server-authoritative idempotent retention (T052, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: FilesRetentionSweeper;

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
    sweeper = h.app.get(FilesRetentionSweeper);
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS1: a due file is deleted (blob removed) + made inaccessible + recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'RetUser');
    const guestId = await guestIdOf(h, org.orgId, 'RetUser');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'to-be-deleted',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    const storageKey = version.storageKey as string;

    // Force the file due (retentionDueAt in the past).
    await h.prisma.file.update({
      where: { id: fileId },
      data: { retentionDueAt: new Date(Date.now() - 1000) },
    });

    const deleted = await sweeper.sweepDueFiles();
    expect(deleted).toBeGreaterThanOrEqual(1);

    // The encrypted blob is GONE from the store.
    await expect(readFile(join(process.cwd(), '.files', storageKey))).rejects.toBeDefined();

    // The file is EXPIRED_DELETED + the version's storage ref nulled.
    const file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.lifecycleState).toBe('EXPIRED_DELETED');
    expect(file.deletedAt).not.toBeNull();
    const v = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    expect(v.storageKey).toBeNull();
    expect(v.sizeBytes).toBeNull();

    // file.expired + file.deleted recorded.
    const expiredEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.expired',
      targetId: fileId,
    });
    const deletedEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.deleted',
      targetId: fileId,
    });
    expect(expiredEv.length).toBe(1);
    expect(deletedEv.length).toBe(1);

    // The file is now inaccessible (list omits it; access → 409 FILE_EXPIRED).
    const list = await listFiles(h, participant.sessionToken, host.meeting.id);
    const items = (list.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeUndefined();
    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    expect(access.status).toBe(409);
    expect(access.body['code']).toBe('FILE_EXPIRED');
  });

  it('US5-AS2: the sweep is idempotent — a re-run does not double-delete/error/resurrect', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    await h.prisma.file.update({
      where: { id: fileId },
      data: { retentionDueAt: new Date(Date.now() - 1000) },
    });

    const first = await sweeper.sweepDueFiles();
    expect(first).toBeGreaterThanOrEqual(1);
    const fileAfterFirst = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(fileAfterFirst.lifecycleState).toBe('EXPIRED_DELETED');

    // A re-run (and an overlapping tick) finds the row no longer ACTIVE-due → no-op.
    const second = await sweeper.sweepDueFiles();
    const third = await sweeper.sweepDueFiles();
    void second;
    void third;
    const fileAfter = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(fileAfter.lifecycleState).toBe('EXPIRED_DELETED'); // not resurrected
    // Exactly one delete event (no double-delete).
    const deletedEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.deleted',
      targetId: fileId,
    });
    expect(deletedEv.length).toBe(1);
  });

  it('US5-AS1: a file due by its own expiresAt is swept (FILE_EXPIRY)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    await h.prisma.file.update({
      where: { id: fileId },
      data: { expiresAt: new Date(Date.now() - 1000), retentionDueAt: new Date(Date.now() - 1000) },
    });
    await sweeper.sweepDueFiles();
    const file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.lifecycleState).toBe('EXPIRED_DELETED');
    expect(['RETENTION_EXPIRY', 'FILE_EXPIRY']).toContain(file.deletionReason);
  });
});
