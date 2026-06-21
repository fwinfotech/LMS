/**
 * T042 — US2 (CRITICAL PATH, SC-004): room lock with a typed refusal. Host
 * locks → locked + audited; a new arrival to the locked room → 409 ROOM_LOCKED
 * (not queued, not connected); host sees locked; unlock → normal admission
 * resumes + audited; already-waiting arrivals remain individually admittable
 * (FR-013).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';

describe('US2 — room lock (T042, SC-004)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function lockableMeeting() {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/host-present`, {
      token: org.owner.accessToken,
    });
    return meeting;
  }

  it('US2-AS1/AS3: host locks → locked:true + lobby.room_locked audited; GET room shows locked', async () => {
    const meeting = await lockableMeeting();
    const lock = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    expect(lock.status).toBe(200);
    expect((lock.body['room'] as { locked: boolean }).locked).toBe(true);

    const get = await api(h, 'GET', `${arrivalsBase(org, meeting.id)}/room`, {
      token: org.owner.accessToken,
    });
    expect((get.body['room'] as { locked: boolean }).locked).toBe(true);

    const room = await h.prisma.lobbyRoom.findUniqueOrThrow({
      where: { meetingId: meeting.id },
    });
    const events = await findAuditEvents(h, {
      action: 'lobby.room_locked',
      targetId: room.id,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.newValue).toMatchObject({ locked: true });
  });

  it('US2-AS2: a new arrival to a locked room → 409 ROOM_LOCKED, not queued, not connected', async () => {
    const meeting = await lockableMeeting();
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    const session = await participantSession(h, meeting, 'Latecomer');
    const arrive = await beginArrival(h, session);
    expect(arrive.status).toBe(409);
    expect(arrive.body['code']).toBe('ROOM_LOCKED');

    // Not queued: no arrival row for this identity.
    const count = await h.prisma.lobbyArrival.count({
      where: { meetingId: meeting.id, claimedDisplayName: 'Latecomer' },
    });
    expect(count).toBe(0);
  });

  it('US2-AS4/AS5: unlock → arrivals held again; already-waiting stay admittable (FR-013)', async () => {
    const meeting = await lockableMeeting();
    // Someone waiting BEFORE the lock.
    const early = await participantSession(h, meeting, 'Early');
    const earlyArrival = (await beginArrival(h, early)).body['arrival'] as { id: string };

    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });

    // The already-waiting arrival is still individually admittable.
    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${earlyArrival.id}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit.status).toBe(200);
    expect((admit.body['arrival'] as { state: string }).state).toBe('ADMITTED');

    // Unlock → a new arrival is held again, and room_unlocked is audited.
    const unlock = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/unlock`, {
      token: org.owner.accessToken,
    });
    expect(unlock.status).toBe(200);
    expect((unlock.body['room'] as { locked: boolean }).locked).toBe(false);

    const late = await participantSession(h, meeting, 'AfterUnlock');
    const lateArrive = await beginArrival(h, late);
    expect(lateArrive.status).toBe(201);
    expect((lateArrive.body['arrival'] as { state: string }).state).toBe('WAITING');

    const room = await h.prisma.lobbyRoom.findUniqueOrThrow({
      where: { meetingId: meeting.id },
    });
    const unlocked = await findAuditEvents(h, {
      action: 'lobby.room_unlocked',
      targetId: room.id,
    });
    expect(unlocked).toHaveLength(1);
  });

  it('lock is idempotent — locking an already-locked room is 200 with no second audit', async () => {
    const meeting = await lockableMeeting();
    const base = `${arrivalsBase(org, meeting.id)}/room/lock`;
    await api(h, 'POST', base, { token: org.owner.accessToken });
    const again = await api(h, 'POST', base, { token: org.owner.accessToken });
    expect(again.status).toBe(200);
    const room = await h.prisma.lobbyRoom.findUniqueOrThrow({
      where: { meetingId: meeting.id },
    });
    const events = await findAuditEvents(h, {
      action: 'lobby.room_locked',
      targetId: room.id,
    });
    expect(events).toHaveLength(1); // idempotent — only one audit
  });
});
