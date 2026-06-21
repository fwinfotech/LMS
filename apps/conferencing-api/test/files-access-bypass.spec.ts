/**
 * T034 — CRITICAL PATH (SC-004/SC-010, FR-012/FR-014): the serve endpoint re-verifies
 * the signed token + re-checks the live state server-side on EVERY fetch. A forged /
 * expired / cross-file / cross-org token is refused + recorded; a PENDING/QUARANTINED/
 * expired file's content GET is refused (the gate beats the token).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TokenService } from '../src/auth/token.service.js';
import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  DriveableMalwareScanAdapter,
  fetchContent,
  fetchContentAtPath,
  grantFile,
  issueFileAccess,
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

describe('Files — access-bypass / data-access-layer default-deny (T034, SC-004)', () => {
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

  it('a forged content token is refused (403 FILE_ACCESS_TOKEN_INVALID)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const res = await fetchContent(h, fileId, 'not-a-real-token');
    expect(res.status).toBe(403);
  });

  it('a cross-file token (signed for file A, used at path B) is refused', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'XFile');
    const guestId = await guestIdOf(h, org.orgId, 'XFile');
    const a = await uploadFile(h, host.hostToken, host.meeting.id, { scanResult: 'PASSED' });
    const b = await uploadFile(h, host.hostToken, host.meeting.id, { scanResult: 'PASSED' });
    await grantFile(h, host.hostToken, host.meeting.id, a.fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    const accessA = await issueFileAccess(h, participant.sessionToken, a.fileId, 'VIEW');
    const tokenA = tokenOf(accessA.body['accessUrl'] as string);
    const res = await fetchContentAtPath(h, b.fileId, tokenA);
    expect(res.status).toBe(403);
  });

  it('a cross-org content token is refused (403)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    const tokens = h.app.get(TokenService);
    const forged = await tokens.signFileAccessToken(
      { fid: fileId, vid: version.id, org: 'another-org', cap: 'VIEW', rk: 'acct:x', sub: 'x' },
      new Date(Date.now() + 60_000),
    );
    const res = await fetchContent(h, fileId, forged);
    expect(res.status).toBe(403);
  });

  it('a non-granted client cannot issue (bypassing the UI) — 403 at the data-access layer', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const stranger = await joinParticipant(h, host.meeting, 'Bypass');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const res = await issueFileAccess(h, stranger.sessionToken, fileId, 'VIEW');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('FILE_NOT_PERMITTED');
  });

  it('an expired access token is refused at the serve (the gate beats the token)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    await joinParticipant(h, host.meeting, 'Expiring');
    const guestId = await guestIdOf(h, org.orgId, 'Expiring');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    const tokens = h.app.get(TokenService);
    const expired = await tokens.signFileAccessToken(
      {
        fid: fileId,
        vid: version.id,
        org: org.orgId,
        cap: 'VIEW',
        rk: `guest:${guestId}`,
        gst: guestId,
      },
      new Date(Date.now() - 1000),
    );
    const res = await fetchContent(h, fileId, expired);
    expect(res.status).toBe(403); // FILE_ACCESS_TOKEN_INVALID (an expired token is rejected by jwtVerify)
  });
});
