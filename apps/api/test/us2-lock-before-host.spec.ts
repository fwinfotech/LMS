/**
 * T043 — US2-AS6 / C6: lock before a host is present → 409 INVALID_LOBBY_STATE,
 * no state change, and the disallowed attempt is recorded (lobby.action_denied).
 * After host-present, lock succeeds.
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
  createWaitingRoomMeeting,
} from './lobby-helpers.js';

describe('US2 — lock before host present (T043, C6)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS6: lock when no host present → 409 INVALID_LOBBY_STATE + recorded; then host-present → lock ok', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);

    const lock = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    expect(lock.status).toBe(409);
    expect(lock.body['code']).toBe('INVALID_LOBBY_STATE');

    // No state change — the room is not locked.
    const room = await h.prisma.lobbyRoom.findUnique({
      where: { meetingId: meeting.id },
    });
    expect(room?.locked ?? false).toBe(false);

    // The disallowed attempt is recorded with a clear reason.
    const denied = await findAuditEvents(h, {
      action: 'lobby.action_denied',
      targetId: room?.id ?? 'none',
    });
    expect(denied.length).toBeGreaterThan(0);
    expect(denied[0]?.newValue).toMatchObject({ reason: 'no_host_present' });

    // Host present → lock succeeds.
    const present = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/room/host-present`,
      { token: org.owner.accessToken },
    );
    expect(present.status).toBe(200);
    expect((present.body['room'] as { hostPresent: boolean }).hostPresent).toBe(true);

    const lock2 = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    expect(lock2.status).toBe(200);
    expect((lock2.body['room'] as { locked: boolean }).locked).toBe(true);
  });
});
