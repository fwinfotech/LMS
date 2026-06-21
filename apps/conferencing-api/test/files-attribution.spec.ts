/**
 * T072 — (SC-011, FR-030): attribution incl. guest; a per-user grant does not outlive
 * the grantee's membership; opaque identity (two files with the same name never
 * collide). A guest accessor's access is attributed to the guest identity; a departed
 * member's per-user grant stops conferring access (re-resolved at access time).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TokenService } from '../src/auth/token.service.js';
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
  type Harness,
  seedMemberWithSession,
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

describe('Files — attribution + departed-member + opaque identity (T072, SC-011)', () => {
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

  it('a guest accessor → the access is attributed to the GUEST identity (actorGuestId)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'GuestAccessor');
    const guest = await h.prisma.guestIdentity.findFirstOrThrow({
      where: { organizationId: org.orgId, displayName: 'GuestAccessor' },
      orderBy: { createdAt: 'desc' },
    });
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guest.id,
      capability: 'DOWNLOAD',
    });
    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    await fetchContent(h, fileId, tokenOf(access.body['accessUrl'] as string));

    const event = await h.prisma.fileAccessEvent.findFirstOrThrow({
      where: { fileId, eventType: 'DOWNLOADED' },
    });
    expect(event.actorType).toBe('GUEST');
    expect(event.actorGuestId).toBe(guest.id);
    expect(event.actorAccountId).toBeNull();
  });

  it('a departed member’s per-user grant stops conferring access (re-resolved at serve)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const member = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    // Grant the member's ACCOUNT per-user DOWNLOAD.
    await h.prisma.fileAccessGrant.create({
      data: {
        organizationId: org.orgId,
        fileId,
        subjectType: 'USER',
        subjectAccountId: member.accountId,
        capability: 'DOWNLOAD',
        grantedByActorType: 'ACCOUNT',
        grantedByAccountId: org.owner.accountId,
        correlationId: 'test',
      },
    });

    // Mint an access token for the member's account (as if issued while a member).
    const tokens = h.app.get(TokenService);
    const tokenWhileMember = await tokens.signFileAccessToken(
      {
        fid: fileId,
        vid: version.id,
        org: org.orgId,
        cap: 'DOWNLOAD',
        rk: `acct:${member.accountId}`,
        sub: member.accountId,
      },
      new Date(Date.now() + 60_000),
    );
    const ok = await fetchContent(h, fileId, tokenWhileMember);
    expect(ok.status).toBe(200); // works while a member

    // The member LEAVES the org (membership revoked).
    await h.prisma.membership.updateMany({
      where: { organizationId: org.orgId, accountId: member.accountId },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    // The same per-user grant no longer confers access (the URL stops working).
    const after = await fetchContent(h, fileId, tokenWhileMember);
    expect(after.status).toBe(403);
  });

  it('two files with the SAME display name never collide (opaque identity, FR-005)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const a = await uploadFile(h, host.hostToken, host.meeting.id, {
      displayName: 'same.pdf',
      bytes: 'file-A',
      scanResult: 'PASSED',
    });
    const b = await uploadFile(h, host.hostToken, host.meeting.id, {
      displayName: 'same.pdf',
      bytes: 'file-B',
      scanResult: 'PASSED',
    });
    expect(a.fileId).not.toBe(b.fileId);
    const va = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId: a.fileId } });
    const vb = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId: b.fileId } });
    expect(va.contentHash).not.toBe(vb.contentHash); // distinct bytes, distinct opaque ids
  });
});
