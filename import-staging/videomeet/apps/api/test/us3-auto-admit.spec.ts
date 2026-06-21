/**
 * T057 — US3: auto-admit rules (FR-016..FR-018). A role/invite-status ADMIT
 * rule admits a matching arrival with no host action (recorded SYSTEM +
 * matchedRuleId); a non-matching/UNKNOWN arrival is held (default-deny); a
 * locked room refuses even an ADMIT-matching arrival; auto vs manual is
 * distinguishable in the queue/timeline.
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
  hostSession,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

async function createRule(
  h: Harness,
  org: TestOrg,
  body: Record<string, unknown>,
): Promise<string> {
  const res = await api(h, 'POST', `/orgs/${org.orgId}/lobby/auto-admit-rules`, {
    token: org.owner.accessToken,
    body,
  });
  if (res.status !== 201) {
    throw new Error(`rule create failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return (res.body['rule'] as { id: string }).id;
}

describe('US3 — auto-admit by role/invite-status (T057)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US3-AS1: a role ADMIT rule auto-admits a matching host, recorded SYSTEM + matchedRuleId', async () => {
    const ruleId = await createRule(h, org, { matchRole: 'HOST', outcome: 'ADMIT' });
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const host = await hostSession(h, meeting);

    const res = await beginArrival(h, host);
    expect(res.status).toBe(201);
    const arrival = res.body['arrival'] as Record<string, unknown>;
    expect(arrival['state']).toBe('ADMITTED'); // no host action

    const events = await findAuditEvents(h, {
      action: 'lobby.auto_admitted',
      targetId: arrival['id'] as string,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('SYSTEM');
    expect(events[0]?.newValue).toMatchObject({ matchedRuleId: ruleId });
  });

  it('US3-AS2/AS3: an INVITED ADMIT rule auto-admits the recognized host while an UNKNOWN guest holds', async () => {
    await createRule(h, org, { matchInviteStatus: 'INVITED', outcome: 'ADMIT' });
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);

    // The host is INVITED (member by role) → auto-admitted.
    const host = await hostSession(h, meeting);
    const hostArrive = await beginArrival(h, host);
    expect((hostArrive.body['arrival'] as { state: string }).state).toBe('ADMITTED');

    // A guest link-holder is UNKNOWN → held (default-deny).
    const guest = await participantSession(h, meeting, 'Unknown Guest');
    const guestArrive = await beginArrival(h, guest);
    expect((guestArrive.body['arrival'] as { state: string }).state).toBe('WAITING');
  });

  it('US3-AS5: a locked room refuses an ADMIT-matching arrival (ROOM_LOCKED)', async () => {
    await createRule(h, org, { matchRole: 'HOST', outcome: 'ADMIT' });
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/host-present`, {
      token: org.owner.accessToken,
    });
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    const host = await hostSession(h, meeting);
    const arrive = await beginArrival(h, host);
    expect(arrive.status).toBe(409);
    expect(arrive.body['code']).toBe('ROOM_LOCKED');
  });

  it('US3-AS6: the timeline distinguishes auto vs manual admissions (decision.kind)', async () => {
    await createRule(h, org, { matchRole: 'HOST', outcome: 'ADMIT' });
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    // Auto-admitted host.
    const host = await hostSession(h, meeting);
    await beginArrival(h, host);
    // Manually-admitted guest.
    const guest = await participantSession(h, meeting, 'Manual Guest');
    const guestArrival = (await beginArrival(h, guest)).body['arrival'] as { id: string };
    await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${guestArrival.id}/admit`,
      { token: org.owner.accessToken },
    );

    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken, true);
    const items = queue.body['items'] as { decision: { kind: string } | null }[];
    const kinds = items.map((i) => i.decision?.kind).filter((k) => k !== undefined);
    expect(kinds).toContain('AUTO_RULE');
    expect(kinds).toContain('MANUAL_HOST');
  });
});
