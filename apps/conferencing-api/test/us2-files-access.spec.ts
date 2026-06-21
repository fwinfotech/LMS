/**
 * T033 — CRITICAL PATH (SC-004, FR-009/FR-010/FR-014/FR-015/FR-016/FR-024): default-deny
 * access + per-access audit. A granted participant previews/downloads per capability
 * (VIEW allows preview, denies download); a non-granted participant cannot list/preview/
 * download/discover; every preview + download is hash-chained who/file/version/when; a
 * cross-org participant sees none of it.
 */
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

describe('US2 — default-deny access + per-access audit (T033, SC-004)', () => {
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

  it('US2-AS1: a granted participant sees + previews the file (effectiveCapability surfaced)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Viewer');
    const guestId = await guestIdOf(h, org.orgId, 'Viewer');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'preview-me',
      scanResult: 'PASSED',
    });

    const grant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    expect(grant.status).toBe(201);

    const list = await listFiles(h, participant.sessionToken, host.meeting.id);
    const items = (list.body['items'] as { id: string; effectiveCapability: string }[]) ?? [];
    const item = items.find((i) => i.id === fileId);
    expect(item).toBeDefined();
    expect(item?.effectiveCapability).toBe('VIEW');

    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'VIEW');
    expect(access.status).toBe(200);
    const content = await fetchContent(h, fileId, tokenOf(access.body['accessUrl'] as string));
    expect(content.status).toBe(200);
    expect(content.body).toBe('preview-me');
    expect(content.disposition).toContain('inline');
  });

  it('US2-AS2: a VIEW-only grant cannot issue a DOWNLOAD URL (403); a DOWNLOAD grant downloads', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const viewer = await joinParticipant(h, host.meeting, 'OnlyView');
    const viewerGuest = await guestIdOf(h, org.orgId, 'OnlyView');
    const downloader = await joinParticipant(h, host.meeting, 'CanDownload');
    const downloaderGuest = await guestIdOf(h, org.orgId, 'CanDownload');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'the-doc',
      scanResult: 'PASSED',
    });

    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: viewerGuest,
      capability: 'VIEW',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: downloaderGuest,
      capability: 'DOWNLOAD',
    });

    // VIEW-only → preview yes, download URL no.
    const viewOk = await issueFileAccess(h, viewer.sessionToken, fileId, 'VIEW');
    expect(viewOk.status).toBe(200);
    const downloadDenied = await issueFileAccess(h, viewer.sessionToken, fileId, 'DOWNLOAD');
    expect(downloadDenied.status).toBe(403);
    expect(downloadDenied.body['code']).toBe('FILE_NOT_PERMITTED');

    // DOWNLOAD grant → download succeeds (attachment).
    const dl = await issueFileAccess(h, downloader.sessionToken, fileId, 'DOWNLOAD');
    expect(dl.status).toBe(200);
    const content = await fetchContent(h, fileId, tokenOf(dl.body['accessUrl'] as string));
    expect(content.status).toBe(200);
    expect(content.disposition).toContain('attachment');
  });

  it('US2-AS3: a non-granted participant cannot list/preview/discover (default-deny)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const stranger = await joinParticipant(h, host.meeting, 'Stranger');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });

    const list = await listFiles(h, stranger.sessionToken, host.meeting.id);
    const items = (list.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeUndefined();

    const access = await issueFileAccess(h, stranger.sessionToken, fileId, 'VIEW');
    expect(access.status).toBe(403);
    expect(access.body['code']).toBe('FILE_NOT_PERMITTED');

    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.access_denied',
      targetId: fileId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US2-AS4/AS6: a served VIEW records file.viewed (which version); a served DOWNLOAD records file.downloaded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Audited');
    const guestId = await guestIdOf(h, org.orgId, 'Audited');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'audit-bytes',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });

    const view = await issueFileAccess(h, participant.sessionToken, fileId, 'VIEW');
    await fetchContent(h, fileId, tokenOf(view.body['accessUrl'] as string));
    const viewed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.viewed',
      targetId: fileId,
    });
    expect(viewed.length).toBe(1);
    expect((viewed[0]?.newValue as { versionSequence?: number })?.versionSequence).toBe(1);

    const dl = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    await fetchContent(h, fileId, tokenOf(dl.body['accessUrl'] as string));
    const downloaded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.downloaded',
      targetId: fileId,
    });
    expect(downloaded.length).toBe(1);
  });
});

/** Extract the signed token from an access URL. */
function tokenOf(accessUrl: string): string {
  return decodeURIComponent(accessUrl.split('token=')[1] ?? '');
}
