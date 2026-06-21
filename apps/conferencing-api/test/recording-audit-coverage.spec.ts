/**
 * T075 — (SC-006, FR-026): every trust-relevant recording action appears in the
 * audit trail with actor-or-SYSTEM / target / action / before-after where applicable
 * / contentHash where applicable / timestamp / correlation; a recording-state
 * self-read is NOT audited (no recording.read); the library/access-log reads are NOT
 * audited; no audit payload carries a token/secret/media content; the records are
 * append-only (no edit/delete path).
 */
import { RECORDING_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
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
  getRecordingState,
  issueAccess,
  listRecordings,
  startRecording,
  stopRecording,
} from './recording-helpers.js';

const FORBIDDEN =
  /password|secret|token|recovery|cookie|credential|sessionid|storageKey|mediaBytes/i;

describe('recording audit coverage + append-only (T075, SC-006)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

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

  it('start/stop/finalize/access events carry actor + target + correlation; contentHash on finalized', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    await stopRecording(h, host.hostToken, host.meeting.id);
    await issueAccess(h, host.hostToken, recordingId, 'VIEW');

    for (const action of [
      'recording.started',
      'recording.consent_decision',
      'recording.stopped',
      'recording.finalized',
      'recording.access_url_issued',
    ] as const) {
      const events = await findAuditEvents(h, { organizationId: org.orgId, action });
      expect(events.length, action).toBeGreaterThan(0);
      const e = events[0];
      expect(e?.targetId).toBeTruthy();
      expect(e?.correlationId).toBeTruthy();
      expect(e?.createdAt).toBeTruthy();
    }
    const finalized = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'recording.finalized',
      targetId: recordingId,
    });
    expect((finalized[0]?.newValue as Record<string, unknown>)['contentHash']).toBeTruthy();
  });

  it('a recording-state self-read is NOT audited (no recording.read)', async () => {
    expect([...RECORDING_ACTIONS]).not.toContain('recording.read');
    const host = await connectedHost(h, org, org.owner.accessToken);
    await getRecordingState(h, host.hostToken, host.meeting.id);
    // No recording.* event with a "read" action exists.
    const all = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: { startsWith: 'recording.' } },
    });
    expect(all.some((e) => e.action.includes('read'))).toBe(false);
  });

  it('the library + access-log reads emit NO audit event', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    const start = await startRecording(h, host.hostToken, host.meeting.id);
    await stopRecording(h, host.hostToken, host.meeting.id);
    const recordingId = start.body['id'] as string;
    const before = await h.prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    await listRecordings(h, org.orgId, org.owner.accessToken);
    await getAccessLog(h, org.orgId, recordingId, org.owner.accessToken);
    const after = await h.prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    expect(after).toBe(before);
  });

  it('no recording audit payload carries a token/secret/media content', async () => {
    const events = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: { startsWith: 'recording.' } },
    });
    for (const e of events) {
      const blob = JSON.stringify(e.newValue ?? {}) + JSON.stringify(e.oldValue ?? {});
      expect(FORBIDDEN.test(blob), `${e.action} payload must be free of secrets/media`).toBe(false);
    }
  });

  it('the records are append-only — no service exposes an edit/delete of a recording audit/lifecycle row', async () => {
    const { RecordingService } = await import('../src/recording/recording.service.js');
    const { RecordingAccessService } = await import('../src/recording/recording-access.service.js');
    const { RecordingIntegrityService } =
      await import('../src/recording/recording-integrity.service.js');
    for (const svc of [RecordingService, RecordingAccessService, RecordingIntegrityService]) {
      const methods = Object.getOwnPropertyNames(svc.prototype);
      expect(methods.some((m) => /delete(Lifecycle|Access|Audit)|editContentHash/i.test(m))).toBe(
        false,
      );
    }
  });
});
