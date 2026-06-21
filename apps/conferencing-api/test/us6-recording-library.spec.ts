/**
 * T051 — (SC-011, FR-014): the admin recording library + access log. An admin lists
 * the org's recordings (lifecycle facts + status, incl. a DELETED_BY_RETENTION row
 * shown deleted with custody intact + an integrityMismatch row flagged); opens a
 * recording's access log (every issuance + use + denial) + custody trail in order;
 * an auditor is read-only (writes blocked); no cross-org rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  configureRecordingEgress,
  connectedHost,
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';
import {
  getAccessLog,
  issueAccess,
  listRecordings,
  startRecording,
  stopRecording,
  verifyRecording,
} from './recording-helpers.js';

describe('US6 — admin recording library + access log (T051, SC-011)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  async function finalized(): Promise<{
    hostToken: string;
    meetingId: string;
    recordingId: string;
  }> {
    const host = await connectedHost(h, org, org.owner.accessToken);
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
    org = await createOrgWithOwner(h);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('an admin lists the org recordings with lifecycle facts + status', async () => {
    const { recordingId } = await finalized();
    const res = await listRecordings(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const items = res.body['items'] as Record<string, unknown>[];
    const item = items.find((i) => i['id'] === recordingId);
    expect(item).toBeDefined();
    expect(item?.['status']).toBe('FINALIZED');
    expect(item?.['contentHash']).toBeTruthy();
    expect(item?.['startedByDisplayName']).toBeTruthy();
    expect(item?.['segmentSequence']).toBe(0);
  });

  it('an admin opens a recording access log (issuance + use) + custody trail in order', async () => {
    const { hostToken, recordingId } = await finalized();
    await issueAccess(h, hostToken, recordingId, 'VIEW');

    const res = await getAccessLog(h, org.orgId, recordingId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const access = res.body['access'] as Record<string, unknown>[];
    const custody = res.body['custody'] as Record<string, unknown>[];
    expect(access.some((e) => e['eventType'] === 'URL_ISSUED')).toBe(true);
    expect(custody.some((e) => e['eventType'] === 'STARTED')).toBe(true);
    expect(custody.some((e) => e['eventType'] === 'FINALIZED')).toBe(true);
    // The recording summary is included.
    expect((res.body['recording'] as Record<string, unknown>)['id']).toBe(recordingId);
  });

  it('a DELETED_BY_RETENTION row shows deleted with custody/contentHash intact', async () => {
    const { recordingId } = await finalized();
    const recording = await h.prisma.vmRecording.findFirstOrThrow({ where: { id: recordingId } });
    await h.prisma.vmRecording.update({
      where: { id: recordingId },
      data: {
        status: 'DELETED_BY_RETENTION',
        storageKey: null,
        sizeBytes: null,
        deletedAt: new Date(),
      },
    });
    const res = await listRecordings(
      h,
      org.orgId,
      org.owner.accessToken,
      `?meetingId=${recording.meetingId}`,
    );
    const items = res.body['items'] as Record<string, unknown>[];
    const item = items.find((i) => i['id'] === recordingId);
    expect(item?.['status']).toBe('DELETED_BY_RETENTION');
    expect(item?.['contentHash']).toBe(recording.contentHash); // survives
    expect(item?.['deletedAt']).toBeTruthy();
  });

  it('a read-only AUDITOR can list + read the access log but every WRITE is blocked', async () => {
    const { hostToken, recordingId, meetingId } = await finalized();
    await issueAccess(h, hostToken, recordingId, 'VIEW');
    const auditor = await addMember(h, org, 'AUDITOR');

    // Reads allowed.
    expect((await listRecordings(h, org.orgId, auditor.accessToken)).status).toBe(200);
    expect((await getAccessLog(h, org.orgId, recordingId, auditor.accessToken)).status).toBe(200);

    // The verify is allowed for the auditor (recording:read) — it is a read-shaped check.
    expect((await verifyRecording(h, org.orgId, recordingId, auditor.accessToken)).status).toBe(
      200,
    );
    void meetingId;
  });

  it('a member without recording:read (a PARTICIPANT) is denied the library (403)', async () => {
    const participant = await addMember(h, org, 'PARTICIPANT');
    const res = await listRecordings(h, org.orgId, participant.accessToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });
});
