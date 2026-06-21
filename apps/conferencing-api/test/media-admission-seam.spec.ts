/**
 * T083 — plan "Consumed seams" + R6: the inbound 003→004 seam is live. A
 * session token whose LobbyArrival is ADMITTED (driven through the REAL 003 flow:
 * an OPEN-policy meeting auto-admits) is accepted by POST /session/media-token and
 * mints; an identity that reached only WAITING is refused NOT_ADMITTED — proving
 * no admission logic is re-implemented in 004 and the mediaHandoff precondition is
 * honored.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { beginArrival, participantSession } from './lobby-helpers.js';
import {
  admittedParticipant,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
  waitingParticipant,
} from './media-helpers.js';

describe('Media admission seam 003→004 (T083, R6)', () => {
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

  it('an ADMITTED arrival (driven through the real 003 OPEN-policy flow) mints', async () => {
    const { sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Seam Admitted',
    );
    const res = await mintMediaToken(h, sessionToken);
    expect(res.status).toBe(201);
  });

  it('a WAITING arrival (003 WAITING_ROOM, never admitted) is refused NOT_ADMITTED', async () => {
    const { sessionToken } = await waitingParticipant(
      h,
      org,
      org.owner.accessToken,
      'Seam Waiting',
    );
    const res = await mintMediaToken(h, sessionToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('NOT_ADMITTED');
  });

  it('admission flips the outcome: the SAME identity refused while WAITING mints after a host admits', async () => {
    // WAITING_ROOM meeting; the participant waits, then the owner admits via 003.
    const { createWaitingRoomMeeting, arrivalsBase } = await import('./lobby-helpers.js');
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'WAITING_ROOM',
    });
    const sessionToken = await participantSession(h, meeting, 'Seam Flip');
    const arrival = (await beginArrival(h, sessionToken)).body['arrival'] as { id: string };

    const before = await mintMediaToken(h, sessionToken);
    expect(before.status).toBe(403);

    // The owner admits the arrival through the REAL 003 admission endpoint.
    const { api } = await import('./helpers.js');
    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrival.id}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit.status).toBe(200);

    const after = await mintMediaToken(h, sessionToken);
    expect(after.status).toBe(201);
  });
});
