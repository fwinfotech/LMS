/**
 * T039 — US3 (CRITICAL PATH [no-stranded under media-plane fault], SC-003/SC-006,
 * FR-006/FR-007): with the MediaServerPort mint stubbed to throw, a return-all STILL
 * flips every membership to roomId:null + closes every room + the session (membership
 * truth is server-side). There is no application path that leaves a member in a closed
 * room. The participant reconciles to the main room on reconnect (GET …/me → roomId
 * null).
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  connectedHost,
  joinParticipant,
} from './media-helpers.js';
import {
  assignToBreakout,
  getMyPlacement,
  openBreakouts,
  returnAllBreakouts,
  roomIdByName,
} from './breakout-helpers.js';

/** A MediaServerPort that always throws — the media plane is unavailable. */
@Injectable()
class FailingMediaServerAdapter {
  async mintToken(): Promise<never> {
    throw new Error('media plane unavailable');
  }
}

describe('breakout no-stranded reconcile under media-plane fault (T039, SC-003/SC-006)', () => {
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

  it('return-all flips every row + closes every room even though the media re-credential fails', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const p1 = await joinParticipant(h, meeting, 'F1');
    const p2 = await joinParticipant(h, meeting, 'F2');
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const roomA = roomIdByName(open.body, 'A');
    const roomB = roomIdByName(open.body, 'B');
    // Assign (mint fails but the rows are written).
    await assignToBreakout(h, hostToken, meeting.id, p1.participantId, roomA);
    await assignToBreakout(h, hostToken, meeting.id, p2.participantId, roomB);

    const res = await returnAllBreakouts(h, hostToken, meeting.id);
    expect(res.status).toBe(200);

    const session = await h.prisma.mediaSession.findFirstOrThrow({ where: { meetingId: meeting.id } });
    const breakout = await h.prisma.breakoutSession.findFirstOrThrow({
      where: { mediaSessionId: session.id },
      orderBy: { openedAt: 'desc' },
    });

    // The load-bearing assertion: zero OPEN rooms, zero non-null memberships, despite
    // the media op failing (the row is the truth).
    const openRooms = await h.prisma.breakoutRoom.count({
      where: { breakoutSessionId: breakout.id, status: 'OPEN' },
    });
    expect(openRooms).toBe(0);
    const stranded = await h.prisma.breakoutMembership.count({
      where: { breakoutSessionId: breakout.id, roomId: { not: null }, leftAt: null },
    });
    expect(stranded).toBe(0);
    expect(breakout.status).toBe('CLOSED');

    // The participant reconciles to the main room on reconnect (GET …/me → roomId null).
    const me = await getMyPlacement(h, p1.sessionToken, meeting.id);
    expect(me.body['roomId']).toBeNull();
    expect(me.body['breakoutSessionId']).toBeNull();
  });
});
