/**
 * T080 — US4 (CRITICAL PATH, SC-008): host override + concurrency. An assistant
 * denies an arrival, the host overrides to ADMIT → host wins, lobby.host_override
 * records the superseded assistant decision in oldValue and the host outcome in
 * newValue; concurrent host+assistant actions never produce a contradictory
 * ADMITTED-and-DENIED state; an assistant calling override → 403 PERMISSION_DENIED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';

describe('US4 — host override + concurrency (T080, SC-008)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function grantedAssistant(meetingId: string) {
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await api(h, 'POST', `${arrivalsBase(org, meetingId)}/prescreening-grants`, {
      token: org.owner.accessToken,
      body: { assistantAccountId: assistant.accountId },
    });
    return assistant;
  }

  it('US4-AS4: assistant denies, host overrides to ADMIT → host wins, override audited old/new', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await grantedAssistant(meeting.id);
    const session = await participantSession(h, meeting, 'Overridden Client');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const deny = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/deny`,
      { token: assistant.accessToken },
    );
    expect(deny.status).toBe(200);
    expect((deny.body['arrival'] as { state: string }).state).toBe('DENIED');

    const override = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/override`,
      { token: org.owner.accessToken, body: { outcome: 'ADMIT' } },
    );
    expect(override.status).toBe(200);
    expect((override.body['arrival'] as { state: string }).state).toBe('ADMITTED');

    const events = await findAuditEvents(h, {
      action: 'lobby.host_override',
      targetId: arrivalId.id,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.oldValue).toMatchObject({ state: 'DENIED' });
    expect(events[0]?.newValue).toMatchObject({ state: 'ADMITTED' });
  });

  it('US4-AS6: an assistant calling override → 403 PERMISSION_DENIED (host-only)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await grantedAssistant(meeting.id);
    const session = await participantSession(h, meeting, 'No Override');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const override = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/override`,
      { token: assistant.accessToken, body: { outcome: 'ADMIT' } },
    );
    expect(override.status).toBe(403);
    expect(override.body['code']).toBe('PERMISSION_DENIED');
  });

  it('US4-AS6: concurrent host admit + assistant deny never yield a contradictory state', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await grantedAssistant(meeting.id);
    const session = await participantSession(h, meeting, 'Race Client');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const [hostRes, assistantRes] = await Promise.all([
      api(h, 'POST', `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`, {
        token: org.owner.accessToken,
      }),
      api(h, 'POST', `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/deny`, {
        token: assistant.accessToken,
      }),
    ]);
    // Exactly one wins the guarded transition; the loser gets a typed 409.
    const statuses = [hostRes.status, assistantRes.status].sort();
    expect(statuses).toEqual([200, 409]);

    // The persisted row is in a single, non-contradictory terminal state.
    const row = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: arrivalId.id },
    });
    expect(['ADMITTED', 'DENIED']).toContain(row.state);
  });
});
