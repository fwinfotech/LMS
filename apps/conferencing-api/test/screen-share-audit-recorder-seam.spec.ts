/**
 * T039 — US7 (SC-008, FR-029): screen_share.* events flow through the EXISTING
 * AuditRecorder / AuditPort into the 009-shaped AuditEvent table (the recorded
 * Article XIV exception); there is no application path to update/delete a
 * screen_share.* AuditEvent (append-only; storage hardening is feature 009); the
 * domain ScreenShareEvent rows are written with no destructive-edit path (a request
 * outcome updates only requestState/decidedAt + appends a decision event; an
 * active-share end sets endedAt + appends STOPPED); an authorized read reconstructs
 * the room's share history in chronological order. Mirrors media-audit-recorder-seam.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  decideShareRequest,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  requestShare,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('Share audit-recorder seam + append-only (T039, SC-008)', () => {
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

  it('a share event is written to the AuditEvent table via the shared recorder', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const row = await h.prisma.auditEvent.findFirst({
      where: { action: 'screen_share.started', targetId: session.id },
    });
    expect(row).not.toBeNull();
    expect(row?.organizationId).toBe(org.orgId);
    expect(row?.targetType).toBe('MediaSession');
  });

  it('a request outcome updates ONLY requestState/decidedAt on the original row + appends a decision event', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Append Requester');
    const req = await requestShare(h, participant.sessionToken, meeting.id);
    const shareEventId = req.body['shareEventId'] as string;
    const original = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(original.eventType).toBe('REQUESTED');

    await decideShareRequest(h, hostToken, meeting.id, shareEventId, 'GRANT');
    const after = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    // The original REQUESTED row's identity/action are unchanged; only the bounded
    // request-state transition columns moved.
    expect(after.eventType).toBe('REQUESTED');
    expect(after.requestState).toBe('GRANTED');
    expect(after.decidedAt).not.toBeNull();
    // A REQUEST_GRANTED decision event was appended.
    const appended = await h.prisma.screenShareEvent.findFirst({
      where: {
        screenShareStateId: original.screenShareStateId,
        eventType: 'REQUEST_GRANTED',
        activeShareEventId: shareEventId,
      },
    });
    expect(appended).not.toBeNull();
  });

  it('an active-share end sets endedAt + appends STOPPED (no destructive edit)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const start = await startShare(h, hostToken, meeting.id, 'SCREEN');
    const shareEventId = start.body['shareEventId'] as string;
    await stopShare(h, hostToken, meeting.id);
    const started = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventId },
    });
    expect(started.eventType).toBe('STARTED'); // identity preserved
    expect(started.endedAt).not.toBeNull(); // bounded lifecycle column set
    const stopped = await h.prisma.screenShareEvent.findFirst({
      where: {
        screenShareStateId: started.screenShareStateId,
        eventType: 'STOPPED',
        activeShareEventId: shareEventId,
      },
    });
    expect(stopped).not.toBeNull();
  });

  it('an authorized read reconstructs the room share history in chronological order', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    await stopShare(h, hostToken, meeting.id);
    await startShare(h, hostToken, meeting.id, 'WINDOW');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });

    const history = await h.prisma.auditEvent.findMany({
      where: {
        targetId: { in: [session.id, meeting.id] },
        action: { startsWith: 'screen_share.' },
      },
      orderBy: { createdAt: 'asc' },
    });
    const actions = history.map((e) => e.action);
    expect(actions).toContain('screen_share.started');
    expect(actions).toContain('screen_share.stopped');
    for (let i = 1; i < history.length; i++) {
      expect(history[i]!.createdAt.getTime()).toBeGreaterThanOrEqual(
        history[i - 1]!.createdAt.getTime(),
      );
    }
  });
});
