/**
 * T072 — CRITICAL PATH (SC-012, FR-025): tenant isolation across every recording
 * surface. No recording / media / access URL / access log / retention state of one
 * org is visible or actionable by another: a host of org B cannot start/access/list
 * org A's recording; a signed token minted for an org-A recording is rejected when
 * presented with an org-B org claim; the storage object key is org-namespaced; the
 * admin library shows only the caller's org.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import {
  fetchMediaAtPath,
  getAccessLog,
  issueAccess,
  listRecordings,
  startRecording,
  stopRecording,
  verifyRecording,
} from './recording-helpers.js';

describe('recording tenant isolation (T072, SC-012/FR-025)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function finalized(
    o: TestOrg,
  ): Promise<{ hostToken: string; meetingId: string; recordingId: string }> {
    const host = await connectedHost(h, o, o.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    return {
      hostToken: host.hostToken,
      meetingId: host.meeting.id,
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
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a host of org B cannot issue access for org A recording (404)', async () => {
    const a = await finalized(orgA);
    const b = await connectedHost(h, orgB, orgB.owner.accessToken);
    const res = await issueAccess(h, b.hostToken, a.recordingId, 'VIEW');
    expect(res.status).toBe(404);
  });

  it('a signed token whose org ≠ the recording org is rejected at the serve endpoint (cross-org)', async () => {
    const a = await finalized(orgA);
    const { TokenService } = await import('../src/auth/token.service.js');
    const tokens = h.app.get(TokenService);
    const crossOrgToken = await tokens.signRecordingAccessToken(
      { rid: a.recordingId, org: orgB.orgId, cap: 'VIEW' },
      new Date(Date.now() + 60_000),
    );
    const res = await fetchMediaAtPath(h, a.recordingId, crossOrgToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('RECORDING_ACCESS_DENIED');
  });

  it('the storage object key is org-namespaced (org/<orgId>/…)', async () => {
    const a = await finalized(orgA);
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: a.recordingId } });
    expect(recording.storageKey).toContain(`org/${orgA.orgId}/recording/`);
  });

  it('the admin library + access-log show ONLY the caller org; cross-org admin → 404/empty', async () => {
    const a = await finalized(orgA);
    const b = await finalized(orgB);

    // Org A admin lists only org A recordings.
    const listA = await listRecordings(h, orgA.orgId, orgA.owner.accessToken);
    const idsA = (listA.body['items'] as Record<string, unknown>[]).map((i) => i['id']);
    expect(idsA).toContain(a.recordingId);
    expect(idsA).not.toContain(b.recordingId);

    // Org A admin reading org B's recording access-log → 404 (tenant isolation).
    const logCross = await getAccessLog(h, orgA.orgId, b.recordingId, orgA.owner.accessToken);
    expect(logCross.status).toBe(404);

    // Org A admin verifying org B's recording → 404.
    const verifyCross = await verifyRecording(h, orgA.orgId, b.recordingId, orgA.owner.accessToken);
    expect(verifyCross.status).toBe(404);
  });

  it('a host of org B cannot read org A meeting recording state (404)', async () => {
    const a = await finalized(orgA);
    const b = await connectedHost(h, orgB, orgB.owner.accessToken);
    // Org B host token against org A meeting → 404 NOT_FOUND.
    const res = await startRecording(h, b.hostToken, a.meetingId);
    expect(res.status).toBe(404);
  });
});
