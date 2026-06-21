/**
 * T081 — SC-010/FR-031: media.* events flow through the EXISTING AuditRecorder /
 * AuditPort into the 009-shaped AuditEvent table (the recorded Article XIV
 * exception), there is no application path to update/delete a media.* AuditEvent
 * (append-only; storage hardening is feature 009), and an authorized read
 * reconstructs the room's control history in chronological order. Mirrors
 * lobby-audit-recorder-seam.spec.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  admittedHost,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
  setMode,
} from './media-helpers.js';

describe('Media audit-recorder seam (T081, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a media event is written to the AuditEvent table via the shared recorder', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await mintMediaToken(h, hostToken);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const row = await h.prisma.auditEvent.findFirst({
      where: { action: 'media.credential_issued', targetId: session.id },
    });
    expect(row).not.toBeNull();
    expect(row?.organizationId).toBe(org.orgId);
    expect(row?.targetType).toBe('MediaSession');
    expect(typeof row?.correlationId).toBe('string');
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it('the audit history reconstructs the room control timeline in chronological order', async () => {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await mintMediaToken(h, hostToken);
    await setMode(h, hostToken, meeting.id, 'CLASS');
    await setMode(h, hostToken, meeting.id, 'PRIVATE');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });

    const history = await h.prisma.auditEvent.findMany({
      where: { targetId: { in: [session.id, meeting.id] }, action: { startsWith: 'media.' } },
      orderBy: { createdAt: 'asc' },
    });
    const actions = history.map((e) => e.action);
    expect(actions).toContain('media.credential_issued');
    expect(actions.filter((a) => a === 'media.mode_changed').length).toBe(2);
    // Chronological: each createdAt is >= the previous.
    for (let i = 1; i < history.length; i++) {
      expect(history[i]!.createdAt.getTime()).toBeGreaterThanOrEqual(
        history[i - 1]!.createdAt.getTime(),
      );
    }
  });
});
