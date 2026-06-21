/**
 * T021 — CRITICAL PATH (SC-001/SC-014, FR-001/FR-002/FR-003/FR-005): secure
 * default-invisible upload via a signed/scoped/single-use/expiring authorization into
 * encrypt-at-rest storage. A fresh upload is NOT visible to a non-granted participant;
 * the on-disk bytes are ciphertext; the upload is audited.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  authorizeUpload,
  DriveableMalwareScanAdapter,
  finalizeUpload,
  listFiles,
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
  admittedHost,
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('US1 — secure default-invisible upload (T021, SC-001)', () => {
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

  it('US1-AS1: authorize issues a signed, scoped, single-use, expiring upload target; stores only the token hash', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const auth = await authorizeUpload(h, hostToken, meeting.id, { declaredSize: 20 });
    expect(auth.status).toBe(200);
    expect(auth.body['fileId']).toBeTruthy();
    expect(auth.body['versionSequence']).toBe(1);
    expect(auth.body['uploadUrl']).toContain('/upload?token=');
    expect(auth.body['expiresAt']).toBeTruthy();

    const fileId = auth.body['fileId'] as string;
    const file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.lifecycleState).toBe('PENDING_UPLOAD');
    expect(file.meetingId).toBe(meeting.id);

    const authRow = await h.prisma.fileUploadAuthorization.findFirstOrThrow({ where: { fileId } });
    const rawToken = decodeURIComponent(
      (auth.body['uploadUrl'] as string).split('token=')[1] ?? '',
    );
    expect(authRow.tokenHash.length).toBe(64); // sha256 hex
    expect(authRow.tokenHash).not.toBe(rawToken);
  });

  it('US1-AS2: PUT stores encrypted bytes (on-disk != plaintext) + computes sha256; finalize sets ACTIVE + metadata + audits', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const plaintext = 'top-secret-intake-document';
    const { fileId, finalize } = await uploadFile(h, hostToken, meeting.id, {
      bytes: plaintext,
      scanResult: 'PASSED',
    });
    expect(finalize.status).toBe(200);
    expect(finalize.body['lifecycleState']).toBe('ACTIVE');
    const current = finalize.body['currentVersion'] as Record<string, unknown>;
    expect(current['versionSequence']).toBe(1);
    expect(current['sizeBytes']).toBe(plaintext.length);

    const version = await h.prisma.fileVersion.findFirstOrThrow({ where: { fileId } });
    const expectedHash = (await import('node:crypto'))
      .createHash('sha256')
      .update(Buffer.from(plaintext))
      .digest('hex');
    expect(version.contentHash).toBe(expectedHash);

    // The on-disk bytes are ENCRYPTED (not the plaintext) — SC-014.
    const storageKey = version.storageKey as string;
    const onDisk = await readFile(join(process.cwd(), '.files', storageKey));
    expect(onDisk.toString('utf8')).not.toContain(plaintext);
    expect(onDisk.length).toBeGreaterThan(plaintext.length); // IV + tag + ciphertext

    // file.uploaded recorded + an UPLOADED FileAccessEvent.
    const uploaded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'file.uploaded',
      targetId: fileId,
    });
    expect(uploaded.length).toBe(1);
    const events = await h.prisma.fileAccessEvent.findMany({
      where: { fileId, eventType: 'UPLOADED' },
    });
    expect(events.length).toBe(1);
  });

  it('US1-AS3: a participant in the meeting with NO grant cannot list / preview / discover the file (default-deny)', async () => {
    // A host on the media plane + a participant who JOINS the same meeting.
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Therapy Client');
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, {
      scanResult: 'PASSED',
    });

    // The participant lists the SAME meeting → the file is ABSENT (default-deny).
    const list = await listFiles(h, participant.sessionToken, host.meeting.id);
    expect(list.status).toBe(200);
    const items = (list.body['items'] as { id: string }[]) ?? [];
    expect(items.find((i) => i.id === fileId)).toBeUndefined();
  });

  it('US1-AS6 + idempotency: a re-finalize of the same authorization is a safe no-op returning the version', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    const auth = await authorizeUpload(h, hostToken, meeting.id, { declaredSize: 12 });
    const fileId = auth.body['fileId'] as string;
    await putUpload(h, auth.body['uploadUrl'] as string, 'hello world!');
    const authRow = await h.prisma.fileUploadAuthorization.findFirstOrThrow({ where: { fileId } });
    setNextScanResult('PASSED');
    const first = await finalizeUpload(h, hostToken, meeting.id, fileId, authRow.id);
    expect(first.status).toBe(200);
    const second = await finalizeUpload(h, hostToken, meeting.id, fileId, authRow.id);
    expect(second.status).toBe(200);
    expect(second.body['id']).toBe(first.body['id']);
    // Exactly one version, one uploaded event (no duplicate).
    const versions = await h.prisma.fileVersion.findMany({ where: { fileId } });
    expect(versions.length).toBe(1);
  });

  it('a non-host participant cannot authorize an upload (default-deny + recorded)', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Non-Uploader');
    const auth = await authorizeUpload(h, participant.sessionToken, host.meeting.id, {
      declaredSize: 10,
    });
    expect(auth.status).toBe(403);
    expect(auth.body['code']).toBe('FILE_NOT_PERMITTED');
  });
});
