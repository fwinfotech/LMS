/**
 * T059 — SC-013: the capacity seam. With a RoomCapacityPort returning 1, a 2nd
 * admit (manual or auto) → 409 LOBBY_CAPACITY_REACHED (checked inside the admit
 * transaction). With the default null adapter, admission proceeds.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ROOM_CAPACITY_PORT } from '../src/lobby/room-capacity.port.js';
import { api, createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  fixedCapacityAdapter,
  participantSession,
} from './lobby-helpers.js';

describe('Lobby capacity seam (T059, SC-013)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(
      [],
      [{ provide: ROOM_CAPACITY_PORT, useClass: fixedCapacityAdapter(1) }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a 2nd manual admit beyond capacity → 409 LOBBY_CAPACITY_REACHED', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const s1 = await participantSession(h, meeting, 'Cap A');
    const s2 = await participantSession(h, meeting, 'Cap B');
    const a1 = (await beginArrival(h, s1)).body['arrival'] as { id: string };
    const a2 = (await beginArrival(h, s2)).body['arrival'] as { id: string };

    const admit1 = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${a1.id}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit1.status).toBe(200);

    const admit2 = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${a2.id}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit2.status).toBe(409);
    expect(admit2.body['code']).toBe('LOBBY_CAPACITY_REACHED');
  });
});

describe('Lobby capacity seam — default unlimited adapter', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness(); // default UnlimitedRoomCapacityAdapter (null)
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('with no cap, admission proceeds for multiple arrivals', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const s1 = await participantSession(h, meeting, 'NoCap A');
    const s2 = await participantSession(h, meeting, 'NoCap B');
    const a1 = (await beginArrival(h, s1)).body['arrival'] as { id: string };
    const a2 = (await beginArrival(h, s2)).body['arrival'] as { id: string };
    const admit1 = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${a1.id}/admit`,
      {
        token: org.owner.accessToken,
      },
    );
    const admit2 = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${a2.id}/admit`,
      {
        token: org.owner.accessToken,
      },
    );
    expect(admit1.status).toBe(200);
    expect(admit2.status).toBe(200);
  });
});
