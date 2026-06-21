/**
 * T039 — CRITICAL PATH (SC-005, FR-010/FR-011/FR-012/FR-013): grant + revocation incl.
 * post-session + the in-flight-URL-stops-working. Grant per-role and per-user; revoke
 * (incl. after the meeting ends) blocks list/preview/download AND makes an already-issued
 * signed access URL stop working; every grant/revoke recorded; both idempotent.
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

async function guestIdOf(h: Harness, orgId: string, displayName: string): Promise<string> {
  const guest = await h.prisma.guestIdentity.findFirstOrThrow({
    where: { organizationId: orgId, displayName },
    orderBy: { createdAt: 'desc' },
  });
  return guest.id;
}

describe('US3 — grant + revoke incl. post-session (T039, SC-005)', () => {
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

  it('US3-AS1: grant per-role + per-user takes effect + recorded; idempotent re-grant returns the existing one', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'GrantUser');
    const guestId = await guestIdOf(h, org.orgId, 'GrantUser');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });

    // Per-role grant.
    const roleGrant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'ROLE',
      subjectRole: 'PARTICIPANT',
      capability: 'VIEW',
    });
    expect(roleGrant.status).toBe(201);
    const granted = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.access_granted',
      targetId: fileId,
    });
    expect(granted.length).toBeGreaterThanOrEqual(1);

    // Per-user grant + idempotency.
    const userGrant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    expect(userGrant.status).toBe(201);
    const again = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    expect(again.body['id']).toBe(userGrant.body['id']); // no duplicate

    // The participant (a PARTICIPANT role + a per-user grant) can now see the file.
    const list = await listFiles(h, participant.sessionToken, host.meeting.id);
    const items = (list.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeDefined();
  });

  it('US3-AS2/AS4: revoke blocks list/preview AND makes an already-issued URL stop working (reason revoked)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'RevokeUser');
    const guestId = await guestIdOf(h, org.orgId, 'RevokeUser');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'will-be-revoked',
      scanResult: 'PASSED',
    });
    const grant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'DOWNLOAD',
    });
    const grantId = grant.body['id'] as string;

    // Issue a DOWNLOAD URL — it works now.
    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    const token = tokenOf(access.body['accessUrl'] as string);
    const before = await fetchContent(h, fileId, token);
    expect(before.status).toBe(200);

    // Revoke the grant.
    const revoked = await revokeFileGrant(h, host.hostToken, host.meeting.id, fileId, grantId);
    expect(revoked.status).toBe(200);
    expect(revoked.body['revokedAt']).toBeTruthy();

    // The participant can no longer list / preview.
    const list = await listFiles(h, participant.sessionToken, host.meeting.id);
    const items = (list.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeUndefined();
    const reissue = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    expect(reissue.status).toBe(403);

    // The ALREADY-ISSUED URL stops working (the serve re-checks revokedAt).
    const after = await fetchContent(h, fileId, token);
    expect(after.status).toBe(403);
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.access_denied',
      targetId: fileId,
    });
    expect(denied.some((e) => (e.newValue as { reason?: string })?.reason === 'revoked')).toBe(
      true,
    );
  });

  it('US3-AS3: revocation still applies AFTER the meeting ends; idempotent re-revoke is a no-op', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'PostSession');
    const guestId = await guestIdOf(h, org.orgId, 'PostSession');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    const grant = await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guestId,
      capability: 'VIEW',
    });
    const grantId = grant.body['id'] as string;

    // End the meeting.
    await h.prisma.meeting.update({
      where: { id: host.meeting.id },
      data: { status: 'ENDED', endedAt: new Date() },
    });

    // Revoke still works after the meeting ended.
    const revoked = await revokeFileGrant(h, host.hostToken, host.meeting.id, fileId, grantId);
    expect(revoked.status).toBe(200);
    expect(revoked.body['revokedAt']).toBeTruthy();

    // The participant can no longer access (after the session ends).
    const reissue = await issueFileAccess(h, participant.sessionToken, fileId, 'VIEW');
    expect(reissue.status).toBe(403);

    // Idempotent re-revoke is a no-op returning current state.
    const reRevoke = await revokeFileGrant(h, host.hostToken, host.meeting.id, fileId, grantId);
    expect(reRevoke.status).toBe(200);
    expect(reRevoke.body['revokedAt']).toBe(revoked.body['revokedAt']);
  });

  it('US3-AS6: there is no "recall" affordance for an already-downloaded copy', async () => {
    // The API exposes only grant/revoke — no recall route. A revoke governs FUTURE
    // access through the system; bytes already downloaded are out of reach (stated).
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    // No "recall" endpoint exists — a DELETE on the file resource is not defined.
    const recall = await (
      await import('./helpers.js')
    ).api(h, 'POST', `/session/${host.meeting.id}/files/${fileId}/recall`, {
      body: { sessionToken: host.hostToken },
    });
    expect(recall.status).toBe(404); // no such route
  });
});
