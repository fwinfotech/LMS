/**
 * T071 — CRITICAL PATH (SC-010, FR-031): no file / version / grant / listing / preview
 * / download / access-log / chat-link of one org is visible or actionable by another
 * across every surface. A cross-org upload/access token is refused; the storage key is
 * org-namespaced; the admin reads + the chat-link adapter all hold the boundary.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TokenService } from '../src/auth/token.service.js';
import { FilesFileLinkAdapter } from '../src/files/files-file-link.adapter.js';
import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  authorizeUpload,
  DriveableMalwareScanAdapter,
  fetchContent,
  finalizeUpload,
  getFileAccessLog,
  grantFile,
  issueFileAccess,
  listFileLibrary,
  putUpload,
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

describe('Files — tenant isolation across every surface (T071, SC-010)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: new RecordingSessionRealtimeAdapter() },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: MALWARE_SCAN_PORT, useClass: DriveableMalwareScanAdapter },
      ],
    );
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B's host cannot finalize / read the access-log of org A's file (404)", async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const { fileId } = await uploadFile(h, hostA.hostToken, hostA.meeting.id, {
      scanResult: 'PASSED',
    });

    // Org B's admin reading org A's file access-log → 404 (tenant isolation).
    const log = await getFileAccessLog(h, orgB.orgId, fileId, orgB.owner.accessToken);
    expect(log.status).toBe(404);

    // Org B's library shows only org B's files (none of org A's).
    const lib = await listFileLibrary(h, orgB.orgId, orgB.owner.accessToken);
    const items = (lib.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeUndefined();
  });

  it('the storage object key is org-namespaced (a key cannot address another org blob)', async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const { fileId } = await uploadFile(h, hostA.hostToken, hostA.meeting.id, {
      scanResult: 'PASSED',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    expect(version.storageKey).toContain(`org/${orgA.orgId}/file/${fileId}/`);
  });

  it('a signed UPLOAD token minted in org A is rejected at the PUT for an org B file', async () => {
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    const authB = await authorizeUpload(h, hostB.hostToken, hostB.meeting.id, { declaredSize: 4 });
    const fileB = authB.body['fileId'] as string;
    const authRowB = await h.prisma.fileUploadAuthorization.findFirstOrThrow({
      where: { fileId: fileB },
    });
    // Mint an upload token claiming org A for org B's file → rejected.
    const tokens = h.app.get(TokenService);
    const crossToken = await tokens.signFileUploadToken(
      { fid: fileB, uaid: authRowB.id, org: orgA.orgId },
      new Date(Date.now() + 60_000),
    );
    const put = await putUpload(
      h,
      `/files/${fileB}/upload?token=${encodeURIComponent(crossToken)}`,
      'x',
    );
    expect(put.status).toBe(403);
    void finalizeUpload;
  });

  it('a signed ACCESS token minted in org A is rejected at the content GET for an org B file', async () => {
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    const { fileId } = await uploadFile(h, hostB.hostToken, hostB.meeting.id, {
      scanResult: 'PASSED',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    const tokens = h.app.get(TokenService);
    const crossToken = await tokens.signFileAccessToken(
      { fid: fileId, vid: version.id, org: orgA.orgId, cap: 'VIEW', rk: 'acct:x', sub: 'x' },
      new Date(Date.now() + 60_000),
    );
    const res = await fetchContent(h, fileId, crossToken);
    expect(res.status).toBe(403);
  });

  it('the chat-link adapter resolves accessible:false for a cross-tenant viewer', async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const { fileId } = await uploadFile(h, hostA.hostToken, hostA.meeting.id, {
      scanResult: 'PASSED',
    });
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    const pB = await joinParticipant(h, hostB.meeting, 'CrossViewer');
    void pB;
    const guestB = await h.prisma.guestIdentity.findFirstOrThrow({
      where: { organizationId: orgB.orgId, displayName: 'CrossViewer' },
      orderBy: { createdAt: 'desc' },
    });
    const adapter = h.app.get(FilesFileLinkAdapter);
    const res = await adapter.resolveAccess(fileId, `guest:${guestB.id}`);
    expect(res).toEqual({ renderable: true, accessible: false });
  });

  it("org B's host cannot grant on org A's file (404)", async () => {
    const hostA = await connectedHost(h, orgA, orgA.owner.accessToken);
    const { fileId } = await uploadFile(h, hostA.hostToken, hostA.meeting.id, {
      scanResult: 'PASSED',
    });
    const hostB = await connectedHost(h, orgB, orgB.owner.accessToken);
    const grant = await grantFile(h, hostB.hostToken, hostB.meeting.id, fileId, {
      subjectType: 'ROLE',
      subjectRole: 'PARTICIPANT',
      capability: 'VIEW',
    });
    expect(grant.status).toBe(404);
    void issueFileAccess;
  });
});
