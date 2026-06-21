/**
 * T051 — US7 (CRITICAL PATH, SC-010): admission audit completeness. Every
 * admission path emits an event with actor-or-rule, target, action, timestamp,
 * before/after where applicable, and a correlation id; no payload contains a
 * token/secret or PII beyond claimed name + reason; an auto_admitted event
 * records the matched rule + actorType SYSTEM (FR-029).
 */
import type { AuditEvent } from '@repo/conferencing-db';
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
} from './lobby-helpers.js';

const FORBIDDEN = /password|secret|token|recovery|cookie|credential|sessionid/i;

function assertCommonShape(event: AuditEvent): void {
  expect(event.action.startsWith('lobby.')).toBe(true);
  expect(event.targetType).not.toBeNull();
  expect(event.targetId).not.toBeNull();
  expect(typeof event.correlationId).toBe('string');
  expect(event.createdAt).toBeInstanceOf(Date);
  // No secret/token key anywhere in the payload.
  const payload = JSON.stringify([event.oldValue, event.newValue]);
  for (const key of Object.keys({
    ...(event.oldValue as object | null),
    ...(event.newValue as object | null),
  })) {
    expect(FORBIDDEN.test(key)).toBe(false);
  }
  expect(payload.toLowerCase()).not.toContain('jwt');
}

describe('Lobby audit completeness (T051, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('arrival_waiting / admitted / denied / room_locked / room_unlocked / left all emit with the required fields', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const base = arrivalsBase(org, meeting.id);

    // arrival_waiting + admitted
    const s1 = await participantSession(h, meeting, 'Audit A');
    const a1 = (await beginArrival(h, s1)).body['arrival'] as { id: string };
    await api(h, 'POST', `${base}/arrivals/${a1.id}/admit`, { token: org.owner.accessToken });

    // denied
    const s2 = await participantSession(h, meeting, 'Audit B');
    const a2 = (await beginArrival(h, s2)).body['arrival'] as { id: string };
    await api(h, 'POST', `${base}/arrivals/${a2.id}/deny`, { token: org.owner.accessToken });

    // left
    const s3 = await participantSession(h, meeting, 'Audit C');
    await beginArrival(h, s3);
    await api(h, 'POST', '/lobby/arrivals/leave', { body: { sessionToken: s3 } });

    // room_locked + room_unlocked
    await api(h, 'POST', `${base}/room/host-present`, { token: org.owner.accessToken });
    await api(h, 'POST', `${base}/room/lock`, { token: org.owner.accessToken });
    await api(h, 'POST', `${base}/room/unlock`, { token: org.owner.accessToken });

    for (const action of [
      'lobby.arrival_waiting',
      'lobby.admitted',
      'lobby.denied',
      'lobby.left',
      'lobby.room_locked',
      'lobby.room_unlocked',
    ] as const) {
      const events = await findAuditEvents(h, { action });
      expect(events.length, `expected ${action} events`).toBeGreaterThan(0);
      for (const e of events) assertCommonShape(e);
    }

    // Admitted carries before/after.
    const admitted = await findAuditEvents(h, { action: 'lobby.admitted', targetId: a1.id });
    expect(admitted[0]?.oldValue).toMatchObject({ state: 'WAITING' });
    expect(admitted[0]?.newValue).toMatchObject({ state: 'ADMITTED' });
  });

  it('US7-AS4: an auto_admitted event records the matchedRuleId + actorType SYSTEM', async () => {
    const rule = await api(h, 'POST', `/orgs/${org.orgId}/lobby/auto-admit-rules`, {
      token: org.owner.accessToken,
      body: { matchRole: 'HOST', outcome: 'ADMIT' },
    });
    const ruleId = (rule.body['rule'] as { id: string }).id;
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const host = await hostSession(h, meeting);
    const arrival = (await beginArrival(h, host)).body['arrival'] as { id: string };

    const events = await findAuditEvents(h, {
      action: 'lobby.auto_admitted',
      targetId: arrival.id,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('SYSTEM');
    expect(events[0]?.actorAccountId).toBeNull();
    expect(events[0]?.newValue).toMatchObject({ matchedRuleId: ruleId, actorType: 'SYSTEM' });
  });
});
