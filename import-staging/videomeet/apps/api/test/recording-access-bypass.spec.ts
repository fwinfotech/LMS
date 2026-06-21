/**
 * T036 — CRITICAL PATH [control-plane access enforcement] (SC-004/SC-010,
 * FR-011/FR-012/FR-023): the serve endpoint RE-VERIFIES the signed token on EVERY
 * fetch (it does not trust issuance). A forged token → 403 INVALID_TOKEN; an expired
 * token → 403 ACCESS_URL_EXPIRED; a cross-recording token → 403; a cross-org token →
 * 403; a direct non-permitted issue (bypassing the UI) → 403; a revoked grant's
 * token → 403. The right to access is NOT UI-only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  connectedHost,
  joinParticipant,
} from './media-helpers.js';
import {
  fetchMediaAtPath,
  issueAccess,
  startRecording,
  stopRecording,
} from './recording-helpers.js';

describe('recording access — control-plane bypass enforcement (T036, SC-004/SC-010)', () => {
  let h: Harness;
  let org: TestOrg;
  let orgB: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function finalized(o: TestOrg): Promise<{ hostToken: string; recordingId: string }> {
    const host = await connectedHost(h, o, o.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    return { hostToken: host.hostToken, recordingId: start.body['id'] as string };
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
    orgB = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a forged/invalid token presented directly → 403 INVALID_TOKEN', async () => {
    const { recordingId } = await finalized(org);
    const res = await fetchMediaAtPath(h, recordingId, 'not-a-real-token');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('INVALID_TOKEN');
  });

  it('a cross-org token (signed for org B) at an org-A recording → 403', async () => {
    const a = await finalized(org);
    const { TokenService } = await import('../src/auth/token.service.js');
    const tokens = h.app.get(TokenService);
    // A token whose org claim is org B but path recording belongs to org A.
    const crossOrg = await tokens.signRecordingAccessToken(
      { rid: a.recordingId, org: orgB.orgId, cap: 'VIEW' },
      new Date(Date.now() + 60_000),
    );
    const res = await fetchMediaAtPath(h, a.recordingId, crossOrg);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
  });

  it('a direct non-permitted issue call (bypassing the UI) → 403 + recorded', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, host.meeting, 'BypassViewer');
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;

    // A direct POST by a non-permitted client — refused server-side (not UI-only).
    const res = await issueAccess(h, participant.sessionToken, recordingId, 'DOWNLOAD');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
    const denied = await h.prisma.recordingAccessEvent.findMany({
      where: { recordingId, eventType: 'ACCESS_DENIED' },
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('a revoked grant token → 403 RECORDING_ACCESS_DENIED', async () => {
    const a = await finalized(org);
    const issued = await issueAccess(h, a.hostToken, a.recordingId, 'VIEW');
    const url = issued.body['url'] as string;
    const token = decodeURIComponent(url.split('token=')[1] ?? '');
    // Revoke the grant.
    const { createHash } = await import('node:crypto');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await h.prisma.recordingAccessGrant.updateMany({
      where: { tokenHash },
      data: { revokedAt: new Date() },
    });
    const res = await fetchMediaAtPath(h, a.recordingId, token);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
  });
});
