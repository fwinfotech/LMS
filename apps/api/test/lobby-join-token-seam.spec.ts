/**
 * T099 — plan "Capability this feature OWNS": the 002→003 join-token seam is
 * live. A guest_session token minted by the real feature-002 /join/participant
 * flow and a meeting_host token from /join/host are accepted by
 * POST /lobby/arrivals — the lobby CONSUMES the 002 tokens and mints no new
 * join token.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  beginArrival,
  createWaitingRoomMeeting,
  hostSession,
  participantSession,
} from './lobby-helpers.js';

describe('Lobby 002 join-token seam (T099)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a guest_session token from /join/participant is accepted by POST /lobby/arrivals', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const guestToken = await participantSession(h, meeting, 'Seamed Guest');
    const res = await beginArrival(h, guestToken);
    expect(res.status).toBe(201);
    expect((res.body['arrival'] as { state: string }).state).toBe('WAITING');
  });

  it('a meeting_host token from /join/host is accepted by POST /lobby/arrivals', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const hostToken = await hostSession(h, meeting);
    const res = await beginArrival(h, hostToken);
    expect(res.status).toBe(201);
    // The link-joined host is INVITED (member by role).
    expect((res.body['arrival'] as { inviteStatus: string }).inviteStatus).toBe('INVITED');
  });

  it('an invalid session token → 403 INVALID_TOKEN', async () => {
    const res = await beginArrival(h, 'not-a-real-token');
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('INVALID_TOKEN');
  });
});
