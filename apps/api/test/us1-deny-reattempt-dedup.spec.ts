/**
 * T025 — US1: deny→re-attempt returns to WAITING (never auto-admitted on the
 * old link, SC-003); FIFO order (SC-006); de-dup keeps one live row per
 * identity (FR-004, the partial unique index); own-status reflects state
 * transitions (FR-002).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  ownStatus,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

describe('US1 — deny re-attempt, FIFO, de-dup (T025)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS5: deny then re-POST with the same link → WAITING again, never auto-admitted (SC-003)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Returner');
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;

    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId}/deny`, {
      token: org.owner.accessToken,
    });

    const reattempt = await beginArrival(h, session);
    expect(reattempt.status).toBe(201);
    const fresh = reattempt.body['arrival'] as Record<string, unknown>;
    expect(fresh['state']).toBe('WAITING'); // back to waiting, NOT admitted
    expect(fresh['id']).not.toBe(arrivalId); // a fresh live row
    expect(fresh['mediaHandoff']).toBeNull();
  });

  it('US1-AS6: three arrivals → queue ordered by arrivedAt ASC (FIFO, longest-waiting first)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const s1 = await participantSession(h, meeting, 'First');
    const s2 = await participantSession(h, meeting, 'Second');
    const s3 = await participantSession(h, meeting, 'Third');
    const a1 = (await beginArrival(h, s1)).body['arrival'] as { id: string };
    const a2 = (await beginArrival(h, s2)).body['arrival'] as { id: string };
    const a3 = (await beginArrival(h, s3)).body['arrival'] as { id: string };

    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const ids = (queue.body['items'] as { id: string }[]).map((i) => i.id);
    expect(ids).toEqual([a1.id, a2.id, a3.id]);
  });

  it('FR-004: the same identity opening the link twice yields ONE live WAITING row', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Twice');
    const first = await beginArrival(h, session);
    const second = await beginArrival(h, session);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    // De-dup: the second begin returns the SAME live arrival.
    expect((second.body['arrival'] as { id: string }).id).toBe(
      (first.body['arrival'] as { id: string }).id,
    );

    const live = await h.prisma.lobbyArrival.count({
      where: {
        meetingId: meeting.id,
        resolvedIdentityKey: { startsWith: 'guest:' },
        state: { in: ['WAITING', 'ADMITTED'] },
        claimedDisplayName: 'Twice',
      },
    });
    expect(live).toBe(1);
  });

  it('FR-002: GET /lobby/arrivals/me reflects WAITING → DENIED without re-query churn', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Watcher');
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;

    let me = await ownStatus(h, session);
    expect((me.body['arrival'] as { state: string }).state).toBe('WAITING');

    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId}/deny`, {
      token: org.owner.accessToken,
    });
    me = await ownStatus(h, session);
    expect((me.body['arrival'] as { state: string }).state).toBe('DENIED');
  });
});
