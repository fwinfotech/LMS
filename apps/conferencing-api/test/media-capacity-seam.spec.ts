/**
 * T024 — US6 capacity seam (SC-013). With a MediaCapacityPort returning 1, the
 * first admitted join mints and a 2nd admitted join whose connect would exceed
 * the connected count → 409 MEDIA_CAPACITY_REACHED (recorded media.access_refused,
 * reason capacity). With the default null adapter both joins proceed (FR-028/C2).
 */
import { afterAll, describe, expect, it } from 'vitest';

import { MEDIA_CAPACITY_PORT } from '../src/media/media-capacity.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, findAuditEvents, type Harness } from './helpers.js';
import {
  admittedParticipant,
  fixedMediaCapacityAdapter,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('Media capacity seam (T024, SC-013)', () => {
  const harnesses: Harness[] = [];

  afterAll(async () => {
    for (const h of harnesses) await h.close();
  });

  it('a cap of 1 refuses the 2nd admitted join with 409 MEDIA_CAPACITY_REACHED (recorded)', async () => {
    const realtime = new RecordingSessionRealtimeAdapter();
    const h = await createHarness(
      [],
      [
        { provide: MEDIA_CAPACITY_PORT, useClass: fixedMediaCapacityAdapter(1) },
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
      ],
    );
    harnesses.push(h);
    const org = await createOrgWithOwner(h);

    // Both participants join the SAME meeting (one media session).
    const first = await admittedParticipant(h, org, org.owner.accessToken, 'Cap One');
    const meetingId = first.meeting.id;
    const firstMint = await mintMediaToken(h, first.sessionToken);
    expect(firstMint.status).toBe(201);

    // A second distinct admitted participant on the same meeting.
    const { participantSession } = await import('./lobby-helpers.js');
    const { beginArrival } = await import('./lobby-helpers.js');
    const secondToken = await participantSession(h, first.meeting, 'Cap Two');
    await beginArrival(h, secondToken);
    const secondMint = await mintMediaToken(h, secondToken);
    expect(secondMint.status).toBe(409);
    expect(secondMint.body['code']).toBe('MEDIA_CAPACITY_REACHED');

    const refused = await findAuditEvents(h, {
      action: 'media.access_refused',
      targetId: meetingId,
    });
    expect(refused.some((r) => (r.newValue as { reason?: string })?.reason === 'capacity')).toBe(
      true,
    );
  });

  it('the default (null) capacity adapter lets both joins proceed', async () => {
    const realtime = new RecordingSessionRealtimeAdapter();
    const h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    harnesses.push(h);
    const org = await createOrgWithOwner(h);

    const first = await admittedParticipant(h, org, org.owner.accessToken, 'Free One');
    const firstMint = await mintMediaToken(h, first.sessionToken);
    expect(firstMint.status).toBe(201);

    const { participantSession, beginArrival } = await import('./lobby-helpers.js');
    const secondToken = await participantSession(h, first.meeting, 'Free Two');
    await beginArrival(h, secondToken);
    const secondMint = await mintMediaToken(h, secondToken);
    expect(secondMint.status).toBe(201);
  });
});
