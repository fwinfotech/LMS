/**
 * T097 — SC-007/SC-010-AS5: default-deny + auditor-write. A PARTICIPANT/AUDITOR
 * (and an ungranted ASSISTANT) attempting any lobby write → 403
 * (PERMISSION_DENIED / PRESCREEN_NOT_GRANTED); an AUDITOR holds zero lobby
 * permissions; default-deny denials are observable in the trail.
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

describe('Lobby default-deny + auditor-write (T097)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a PARTICIPANT cannot read or admit (403 PERMISSION_DENIED)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const session = await participantSession(h, meeting, 'PD One');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const read = await api(h, 'GET', `${arrivalsBase(org, meeting.id)}/arrivals`, {
      token: participant.accessToken,
    });
    expect(read.status).toBe(403);

    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: participant.accessToken },
    );
    expect(admit.status).toBe(403);
    expect(admit.body['code']).toBe('PERMISSION_DENIED');
  });

  it('an AUDITOR holds zero lobby permissions — every lobby write/read is 403', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');

    const read = await api(h, 'GET', `${arrivalsBase(org, meeting.id)}/arrivals`, {
      token: auditor.accessToken,
    });
    expect(read.status).toBe(403);

    const lock = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: auditor.accessToken,
    });
    expect(lock.status).toBe(403);

    const rule = await api(h, 'POST', `/orgs/${org.orgId}/lobby/auto-admit-rules`, {
      token: auditor.accessToken,
      body: { matchRole: 'HOST', outcome: 'ADMIT' },
    });
    expect(rule.status).toBe(403);

    // The guard-level denials are recorded (access.denied is 001's event).
    const denied = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: auditor.accountId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });

  it('an ungranted ASSISTANT write is recorded as lobby.action_denied (default-deny observable)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const assistant = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const session = await participantSession(h, meeting, 'AD One');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: assistant.accessToken },
    );
    expect(admit.status).toBe(403);
    expect(admit.body['code']).toBe('PRESCREEN_NOT_GRANTED');

    const denied = await findAuditEvents(h, {
      action: 'lobby.action_denied',
      actorAccountId: assistant.accountId,
    });
    expect(denied.length).toBeGreaterThan(0);
  });
});
