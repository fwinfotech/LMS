/**
 * T048 — (SC-008, FR-026): the evidence-pack fileAccess section populates from this
 * feature's FileAccessEvent rows for the session — with NO pack reshape. A session
 * that exchanged files reflects which files were exchanged + who accessed them; a
 * session with no files still yields fileAccess:[]; the section is tenant-scoped.
 */
import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PRISMA } from '../src/database/database.module.js';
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
import { api, createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

interface Pack {
  session: { sessionRef: string; meetingRef?: string };
  recording: { items: unknown[] };
  fileAccess: { fileRef: string; action: string; actor: { type: string }; createdAt: string }[];
  consent: unknown[];
  timeline: unknown[];
  verification: { intact: boolean };
}

function tokenOf(accessUrl: string): string {
  return decodeURIComponent(accessUrl.split('token=')[1] ?? '');
}

describe('Files — evidence-pack fileAccess population (T048, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;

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
    prisma = h.app.get<PrismaClient>(PRISMA);
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  async function pack(sessionRef: string, token: string): Promise<{ status: number; body: Pack }> {
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/sessions/${sessionRef}/evidence-pack`,
      { token },
    );
    return { status: res.status, body: res.body as unknown as Pack };
  }

  it('a session that exchanged files populates fileAccess (which files + who); pack shape unchanged', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'PackViewer');
    const guest = await prisma.guestIdentity.findFirstOrThrow({
      where: { organizationId: org.orgId, displayName: 'PackViewer' },
      orderBy: { createdAt: 'desc' },
    });
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      bytes: 'pack-bytes',
      scanResult: 'PASSED',
    });
    await grantFile(h, host.hostToken, host.meeting.id, fileId, {
      subjectType: 'USER',
      subjectGuestId: guest.id,
      capability: 'DOWNLOAD',
    });
    const access = await issueFileAccess(h, participant.sessionToken, fileId, 'DOWNLOAD');
    await fetchContent(h, fileId, tokenOf(access.body['accessUrl'] as string));

    // The evidence pack is keyed by the MediaSession id (sessionRef).
    const session = await prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const { status, body } = await pack(session.id, org.owner.accessToken);
    expect(status).toBe(200);

    // fileAccess is NO LONGER empty and reflects the exchange.
    expect(body.fileAccess.length).toBeGreaterThan(0);
    const actions = body.fileAccess.map((f) => f.action);
    expect(actions).toContain('UPLOADED');
    expect(actions).toContain('DOWNLOADED');
    expect(body.fileAccess.every((f) => f.fileRef === fileId)).toBe(true);

    // Pack shape unchanged — the other sections are still present + correctly shaped.
    expect(Array.isArray(body.timeline)).toBe(true);
    expect(Array.isArray(body.recording.items)).toBe(true);
    expect(Array.isArray(body.consent)).toBe(true);
    expect(body.consent.length).toBe(0);
    expect(typeof body.verification.intact).toBe('boolean');

    // Facts only — never file content.
    expect(JSON.stringify(body.fileAccess)).not.toContain('pack-bytes');
  });

  it('a session with no files still yields fileAccess:[] (the empty default holds)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const session = await prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });
    const { body } = await pack(session.id, org.owner.accessToken);
    expect(body.fileAccess.length).toBe(0);
  });

  it('the fileAccess section is tenant-scoped (another org’s rows never appear)', async () => {
    // Org A exchanges a file; org B's admin composing org A's pack would 404 (cross-org).
    const host = await connectedHost(h, org, org.owner.accessToken);
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });
    void fileId;
    const session = await prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: host.meeting.id },
    });

    const orgB = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/audit/sessions/${session.id}/evidence-pack`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404); // org B cannot see org A's session
  });
});
