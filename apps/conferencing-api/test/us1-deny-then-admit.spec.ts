/**
 * T025b — FR-010 / spec edge case "Host denies, then changes their mind". A
 * denied arrival is terminal; reversal flows through re-presentation (a fresh
 * WAITING row), then the host admits the fresh row — the later decision
 * supersedes the earlier denial in the reconstructable timeline. A direct admit
 * targeting the still-DENIED row is 409 NOT_WAITING.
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

describe('US1 — deny then change of mind (T025b, FR-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('deny → re-present → admit fresh row; direct admit of the DENIED row is 409 NOT_WAITING', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Reconsidered');
    const begin = await beginArrival(h, session);
    const deniedId = (begin.body['arrival'] as { id: string }).id;

    const deny = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${deniedId}/deny`,
      { token: org.owner.accessToken },
    );
    expect(deny.status).toBe(200);

    // A direct admit of the terminal DENIED row is rejected (reversal flows
    // through re-presentation, not mutating the terminal row).
    const reAdmit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${deniedId}/admit`,
      { token: org.owner.accessToken },
    );
    expect(reAdmit.status).toBe(409);
    expect(reAdmit.body['code']).toBe('NOT_WAITING');

    // Re-present → fresh WAITING row → admit it.
    const fresh = await beginArrival(h, session);
    const freshId = (fresh.body['arrival'] as { id: string }).id;
    expect(freshId).not.toBe(deniedId);
    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${freshId}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit.status).toBe(200);
    expect((admit.body['arrival'] as { state: string }).state).toBe('ADMITTED');

    // Both decisions appear in the trail — the later admit supersedes the denial.
    const denied = await findAuditEvents(h, { action: 'lobby.denied', targetId: deniedId });
    const admitted = await findAuditEvents(h, { action: 'lobby.admitted', targetId: freshId });
    expect(denied).toHaveLength(1);
    expect(admitted).toHaveLength(1);
  });
});
