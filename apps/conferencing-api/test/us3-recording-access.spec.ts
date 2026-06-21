/**
 * T035 — CRITICAL PATH (SC-004, FR-011/FR-012/FR-013): role-gated signed access +
 * full access audit. A permitted caller gets a signed expiring single-recording URL
 * (issuance recorded, only the token HASH stored); using it streams the decrypted
 * media (use recorded); a non-permitted caller is denied (no URL, no media, recorded);
 * an expired URL grants nothing; a cross-recording / cross-org token is refused;
 * deleted/not-finalized access returns the right 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  joinParticipant,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import {
  fetchMedia,
  fetchMediaAtPath,
  issueAccess,
  startRecording,
  stopRecording,
} from './recording-helpers.js';

describe('US3 — role-gated signed access + audit (T035, SC-004)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function finalizedRecording(): Promise<{
    meetingId: string;
    hostToken: string;
    recordingId: string;
  }> {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    return {
      meetingId: host.meeting.id,
      hostToken: host.hostToken,
      recordingId: start.body['id'] as string,
    };
  }

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a permitted host issues a signed URL (issuance recorded, only token hash stored)', async () => {
    const { hostToken, recordingId } = await finalizedRecording();
    const res = await issueAccess(h, hostToken, recordingId, 'DOWNLOAD');
    expect(res.status).toBe(200);
    expect(res.body['capability']).toBe('DOWNLOAD');
    expect(res.body['expiresAt']).toBeTruthy();
    expect(res.body['url']).toContain(`/recordings/${recordingId}/media?token=`);

    // A grant persisted with only the token HASH (the raw token never stored).
    const grants = await h.prisma.recordingAccessGrant.findMany({
      where: { recordingId },
    });
    expect(grants.length).toBe(1);
    expect(grants[0]?.tokenHash.length).toBe(64); // sha256 hex
    const url = res.body['url'] as string;
    const rawToken = decodeURIComponent(url.split('token=')[1] ?? '');
    expect(grants[0]?.tokenHash).not.toBe(rawToken);

    // recording.access_url_issued + a URL_ISSUED access event recorded.
    const issued = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.access_url_issued',
      targetId: recordingId,
    });
    expect(issued.length).toBe(1);
    const events = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'URL_ISSUED' },
    });
    expect(events.length).toBe(1);
  });

  it('using the URL streams the decrypted media + records the use (download)', async () => {
    const { hostToken, recordingId } = await finalizedRecording();
    const issued = await issueAccess(h, hostToken, recordingId, 'DOWNLOAD');
    const url = issued.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');

    const media = await fetchMedia(h, recordingId, token);
    expect(media.status).toBe(200);
    expect(media.contentType).toContain('video/webm');
    // The served body is the DECRYPTED plaintext stand-in.
    expect(media.body).toContain('videomeet-recording');

    const downloaded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.downloaded',
      targetId: recordingId,
    });
    expect(downloaded.length).toBe(1);
    const use = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'DOWNLOADED' },
    });
    expect(use.length).toBe(1);
  });

  it('an org ADMIN (member token) is permitted to issue + view', async () => {
    const { recordingId } = await finalizedRecording();
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: true });
    const res = await issueAccess(h, admin.accessToken, recordingId, 'VIEW');
    expect(res.status).toBe(200);
    const url = res.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');
    const media = await fetchMedia(h, recordingId, token);
    expect(media.status).toBe(200);
    const viewed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.viewed',
      targetId: recordingId,
    });
    expect(viewed.length).toBeGreaterThan(0);
  });

  it('a non-permitted caller (a participant) → 403, no URL, no media, recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'Viewer');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    const res = await issueAccess(h, participant.sessionToken, recordingId, 'VIEW');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
    // No grant issued.
    const grants = await h.prisma.recordingAccessGrant.findMany({ where: { recordingId } });
    expect(grants.length).toBe(0);
    // recording.access_denied + an ACCESS_DENIED event recorded.
    const denied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.access_denied',
      targetId: recordingId,
    });
    expect(denied.length).toBeGreaterThan(0);
    const events = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'ACCESS_DENIED' },
    });
    expect(events.some((e) => e.reason === 'not_permitted')).toBe(true);
  });

  it('an EXPIRED URL grants nothing (403 ACCESS_URL_EXPIRED + recorded)', async () => {
    const { hostToken, recordingId } = await finalizedRecording();
    const issued = await issueAccess(h, hostToken, recordingId, 'VIEW');
    const url = issued.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');
    // Expire the grant by moving its expiry into the past (the token's exp is also
    // checked; here we forge an already-expired token via a tiny TTL is not possible,
    // so we assert via a token minted with a past exp through the service directly).
    const { TokenService } = await import('../src/auth/token.service.js');
    const tokens = h.app.get(TokenService);
    const expiredToken = await tokens.signRecordingAccessToken(
      { rid: recordingId, org: org.orgId, cap: 'VIEW' },
      new Date(Date.now() - 1000),
    );
    const media = await fetchMediaAtPath(h, recordingId, expiredToken);
    expect(media.status).toBe(403);
    expect(media.body['code']).toBe('ACCESS_URL_EXPIRED');
    void token;
    const denied = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'ACCESS_DENIED', reason: 'expired' },
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('a token for recording A used at /recordings/B/media → 403 (single-recording scope)', async () => {
    const a = await finalizedRecording();
    const b = await finalizedRecording();
    const issued = await issueAccess(h, a.hostToken, a.recordingId, 'VIEW');
    const url = issued.body['url'] as string;
    const tokenForA = decodeURIComponent(url.split('token=')[1] ?? '');

    const media = await fetchMediaAtPath(h, b.recordingId, tokenForA);
    expect(media.status).toBe(403);
    expect(media.body['code']).toBe('RECORDING_ACCESS_DENIED');
  });

  it('access to a not-finalized recording → 409 RECORDING_NOT_FINALIZED; cross-org → 404', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    // Still ACTIVE (not finalized).
    const res = await issueAccess(h, host.hostToken, start.body['id'] as string, 'VIEW');
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('RECORDING_NOT_FINALIZED');
    await stopRecording(h, host.hostToken, host.meeting.id);

    // A recording id in another org → 404 NOT_FOUND (tenant isolation).
    const orgB = await createOrgWithOwner(h);
    const b = await connectedHost(h, orgB, orgB.owner.accessToken);
    const bStart = await startRecording(h, b.hostToken, b.meeting.id);
    await stopRecording(h, b.hostToken, b.meeting.id);
    const cross = await issueAccess(h, host.hostToken, bStart.body['id'] as string, 'VIEW');
    expect(cross.status).toBe(404);
  });
});
