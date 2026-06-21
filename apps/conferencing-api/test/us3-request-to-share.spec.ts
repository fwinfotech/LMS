/**
 * T041 — US3 (SC-004, FR-010/FR-011/FR-012/FR-013): a participant requests to
 * share (notifies the host via the staff room, appears in the host's pending list),
 * the host grants (grant upserted, the participant may share) or denies, the
 * requester cancels; an action on an already-decided request → 409
 * SHARE_REQUEST_NOT_PENDING; acting on one request never touches others; an
 * already-permitted participant → 409 ALREADY_PERMITTED; a duplicate request →
 * 409 SHARE_REQUEST_PENDING; a non-host decision / non-requester cancel → 403.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  cancelShareRequest,
  connectedHost,
  decideShareRequest,
  getShare,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  requestShare,
  startShare,
} from './media-helpers.js';

describe('US3 request-to-share (T041, SC-004)', () => {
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

  it('US3-AS1: request → PENDING row, recorded, staff push, appears in host pendingRequests', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Requester One');

    const req = await requestShare(h, participant.sessionToken, meeting.id);
    expect(req.status).toBe(201);
    expect(req.body['requestState']).toBe('PENDING');
    const shareEventId = req.body['shareEventId'] as string;

    const row = await h.prisma.screenShareEvent.findUniqueOrThrow({ where: { id: shareEventId } });
    expect(row.eventType).toBe('REQUESTED');
    expect(row.requestState).toBe('PENDING');

    const requested = await findAuditEvents(h, { action: 'screen_share.requested' });
    expect(requested.length).toBeGreaterThanOrEqual(1);
    expect(
      realtime.shareRequests.filter((r) => r.meetingId === meeting.id).length,
    ).toBeGreaterThanOrEqual(1);

    // The host sees it pending; a non-host does not (default-deny on the wire).
    const hostView = await getShare(h, hostToken, meeting.id);
    const pending = hostView.body['pendingRequests'] as unknown[];
    expect(pending.length).toBeGreaterThanOrEqual(1);
    const participantView = await getShare(h, participant.sessionToken, meeting.id);
    expect(participantView.body['pendingRequests']).toEqual([]);
  });

  it('US3-AS2: host grants → GRANTED + grant upserted + recorded; the participant may share', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Requester Grant');
    const req = await requestShare(h, participant.sessionToken, meeting.id);
    const shareEventId = req.body['shareEventId'] as string;

    const decide = await decideShareRequest(h, hostToken, meeting.id, shareEventId, 'GRANT');
    expect(decide.status).toBe(200);
    expect(decide.body['requestState']).toBe('GRANTED');

    const granted = await findAuditEvents(h, {
      action: 'screen_share.request_granted',
      targetId: participant.participantId,
    });
    expect(granted.length).toBeGreaterThanOrEqual(1);

    const share = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(share.status).toBe(201);
  });

  it('US3-AS3: host denies → DENIED + recorded; the participant cannot share', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Requester Deny');
    const req = await requestShare(h, participant.sessionToken, meeting.id);
    const shareEventId = req.body['shareEventId'] as string;

    const decide = await decideShareRequest(h, hostToken, meeting.id, shareEventId, 'DENY');
    expect(decide.status).toBe(200);
    expect(decide.body['requestState']).toBe('DENIED');
    const denied = await findAuditEvents(h, {
      action: 'screen_share.request_denied',
      targetId: participant.participantId,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);

    const blocked = await startShare(h, participant.sessionToken, meeting.id, 'SCREEN');
    expect(blocked.status).toBe(403);
  });

  it('US3-AS4: requester cancels → CANCELLED + recorded; a decision on a decided request → 409', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const participant = await joinParticipant(h, meeting, 'Requester Cancel');
    const req = await requestShare(h, participant.sessionToken, meeting.id);
    const shareEventId = req.body['shareEventId'] as string;

    const cancel = await cancelShareRequest(h, participant.sessionToken, meeting.id, shareEventId);
    expect(cancel.status).toBe(200);
    expect(cancel.body['requestState']).toBe('CANCELLED');
    const cancelled = await findAuditEvents(h, { action: 'screen_share.request_cancelled' });
    expect(cancelled.length).toBeGreaterThanOrEqual(1);

    // A grant on the now-cancelled request → 409 SHARE_REQUEST_NOT_PENDING.
    const decide = await decideShareRequest(h, hostToken, meeting.id, shareEventId, 'GRANT');
    expect(decide.status).toBe(409);
    expect(decide.body['code']).toBe('SHARE_REQUEST_NOT_PENDING');
  });

  it('US3-AS5: acting on one request does not affect others (independence)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Indep One');
    const p2 = await joinParticipant(h, meeting, 'Indep Two');
    const r1 = await requestShare(h, p1.sessionToken, meeting.id);
    const r2 = await requestShare(h, p2.sessionToken, meeting.id);
    const id1 = r1.body['shareEventId'] as string;
    const id2 = r2.body['shareEventId'] as string;

    await decideShareRequest(h, hostToken, meeting.id, id1, 'GRANT');
    // p2's request is still PENDING.
    const row2 = await h.prisma.screenShareEvent.findUniqueOrThrow({ where: { id: id2 } });
    expect(row2.requestState).toBe('PENDING');
    expect(id1).not.toBe(id2);
  });

  it('US3-AS6: already-permitted → 409 ALREADY_PERMITTED; duplicate → 409 SHARE_REQUEST_PENDING; non-host decision / non-requester cancel → 403', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    // The host already has permission → request returns 409 ALREADY_PERMITTED.
    const hostReq = await requestShare(h, hostToken, meeting.id);
    expect(hostReq.status).toBe(409);
    expect(hostReq.body['code']).toBe('ALREADY_PERMITTED');

    const p1 = await joinParticipant(h, meeting, 'Dup Requester');
    const first = await requestShare(h, p1.sessionToken, meeting.id);
    expect(first.status).toBe(201);
    const dup = await requestShare(h, p1.sessionToken, meeting.id);
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('SHARE_REQUEST_PENDING');

    const shareEventId = first.body['shareEventId'] as string;
    // A non-host (another participant) deciding → 403.
    const p2 = await joinParticipant(h, meeting, 'Not Host');
    const decide = await decideShareRequest(h, p2.sessionToken, meeting.id, shareEventId, 'GRANT');
    expect(decide.status).toBe(403);
    expect(decide.body['code']).toBe('SHARE_PERMISSION_DENIED');
    // A non-requester cancelling → 403.
    const cancel = await cancelShareRequest(h, p2.sessionToken, meeting.id, shareEventId);
    expect(cancel.status).toBe(403);
  });
});
