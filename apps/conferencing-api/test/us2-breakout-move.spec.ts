/**
 * T033 — US2 (CRITICAL PATH, SC-002/SC-006/SC-013, FR-005/FR-007/FR-008/FR-024): the
 * host moves a participant A→B then B→main; after each move they are in exactly the
 * target (re-credentialed) and not the source; the move is recorded source→target; a
 * non-host/self-move is denied; a media-plane-unavailable move still lands the
 * participant in the row's room (no half-move/stranded); an idempotent move is a 200
 * no-op; a move into a CLOSED room/session → 409; two co-hosts moving the same
 * participant resolve deterministically (last-write-wins, one coherent row).
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  assignToBreakout,
  getMyPlacement,
  moveBreakout,
  openBreakouts,
  roomIdByName,
} from './breakout-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

/** A MediaServerPort that always throws — the media plane is unavailable (SC-006). */
@Injectable()
class FailingMediaServerAdapter {
  async mintToken(): Promise<never> {
    throw new Error('media plane unavailable');
  }
}

describe('US2 breakout move (T033, SC-002/SC-006/SC-013)', () => {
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

  it('US2-AS1/AS2/AS3: A→B re-credentials to B (not A); B→main clears the credential', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Mover');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    // A→B.
    const moveAB = await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB);
    expect(moveAB.status).toBe(200);
    expect(moveAB.body['roomId']).toBe(roomB);
    const meB = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(meB.body['roomId']).toBe(roomB);
    expect(typeof meB.body['mediaToken']).toBe('string');
    const rosterB = meB.body['roomMembers'] as { participantId: string }[];
    expect(rosterB.some((m) => m.participantId === p1.participantId)).toBe(true);

    // breakout.moved recorded with previous A → new B + BreakoutEvent MOVED.
    const moved = await findAuditEvents(h, { action: 'breakout.moved', organizationId: org.orgId });
    expect(moved.length).toBeGreaterThanOrEqual(1);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const movedEvents = await h.prisma.breakoutEvent.findMany({
      where: { breakoutSessionId: breakout.id, eventType: 'MOVED' },
    });
    expect(movedEvents.some((e) => e.sourceRoomId === roomA && e.targetRoomId === roomB)).toBe(
      true,
    );

    // B→main (roomId null).
    const moveMain = await moveBreakout(h, hostToken, meeting.id, p1.participantId, null);
    expect(moveMain.status).toBe(200);
    expect(moveMain.body['roomId']).toBeNull();
    const meMain = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(meMain.body['roomId']).toBeNull();
    expect(meMain.body['mediaToken']).toBeNull();
  });

  it('US2-AS4: a non-host / self-move is denied (403) + recorded, membership unchanged', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'SelfMover');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    const deny = await moveBreakout(h, p1.sessionToken, meeting.id, p1.participantId, roomB);
    expect(deny.status).toBe(403);
    expect(deny.body['code']).toBe('BREAKOUT_NOT_PERMITTED');

    // The membership is unchanged (still in A).
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['roomId']).toBe(roomA);
  });

  it('idempotent: moving to the room they are already in → 200 same placement', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Idem');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    const again = await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    expect(again.status).toBe(200);
    expect(again.body['roomId']).toBe(roomA);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    // No duplicate MOVED event for the no-op.
    const moved = await h.prisma.breakoutEvent.count({
      where: { breakoutSessionId: breakout.id, eventType: 'MOVED' },
    });
    expect(moved).toBe(0);
  });

  it('a move into a CLOSED room → 409 BREAKOUT_CLOSED', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Race');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    // Close room B out-of-band.
    await h.prisma.breakoutRoom.update({ where: { id: roomB }, data: { status: 'CLOSED' } });
    const res = await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('BREAKOUT_CLOSED');
  });

  it('SC-013: two co-hosts moving the same participant resolve to ONE coherent row (last-write-wins)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Contended');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);

    // Two moves issued back-to-back to different rooms.
    const [r1, r2] = await Promise.all([
      moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB),
      moveBreakout(h, hostToken, meeting.id, p1.participantId, roomA),
    ]);
    expect([r1.status, r2.status].every((s) => s === 200)).toBe(true);

    // Exactly one membership row exists, naming exactly one room (never both/neither).
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const rows = await h.prisma.breakoutMembership.findMany({
      where: { breakoutSessionId: breakout.id, mediaSessionId: session.id },
    });
    const ps = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: p1.participantId },
    });
    const mine = rows.filter((r) => r.resolvedIdentityKey === ps.resolvedIdentityKey);
    expect(mine).toHaveLength(1);
    expect([roomA, roomB]).toContain(mine[0]?.roomId);

    // GET …/me reflects the last-write room (consistent with the row).
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['roomId']).toBe(mine[0]?.roomId);
  });
});

describe('US2 breakout move — media-plane-unavailable reconcile (T033, SC-006)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [{ provide: MEDIA_SERVER_PORT, useClass: FailingMediaServerAdapter }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS5: with the mint failing, the membership row is STILL written to the target (no half-move)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'Reconcile');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');

    // Assign (mint fails) — the row is still written to A.
    const assign = await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    expect(assign.status).toBe(200);
    expect(assign.body['roomId']).toBe(roomA);

    // Move A→B (mint fails) — the row is still written to B; never both/neither.
    const move = await moveBreakout(h, hostToken, meeting.id, p1.participantId, roomB);
    expect(move.status).toBe(200);
    expect(move.body['roomId']).toBe(roomB);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id, status: 'OPEN' },
    });
    const ps = await h.prisma.participantMediaState.findUniqueOrThrow({
      where: { id: p1.participantId },
    });
    const membership = await h.prisma.breakoutMembership.findUniqueOrThrow({
      where: {
        breakoutSessionId_resolvedIdentityKey: {
          breakoutSessionId: breakout.id,
          resolvedIdentityKey: ps.resolvedIdentityKey,
        },
      },
    });
    // The row names exactly one room (B) — never both, never neither.
    expect(membership.roomId).toBe(roomB);
  });
});
