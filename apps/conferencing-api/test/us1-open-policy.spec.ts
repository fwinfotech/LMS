/**
 * T025a — FR-003 / spec edge case "Arrival on a meeting that does not require
 * admission". An OPEN-policy meeting proceeds directly to ADMITTED (no WAITING
 * hold) while the entry is still recorded for the timeline (SC-001 — never
 * silently unaudited); a waiting-room-only control (lock) on the OPEN room is
 * 409 ADMISSION_POLICY_OPEN.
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
  readQueue,
} from './lobby-helpers.js';

describe('US1 — OPEN admission policy (T025a, FR-003)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('OPEN policy → arrival ADMITTED directly, entry recorded, no held queue row', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const session = await participantSession(h, meeting, 'Open Client');

    const res = await beginArrival(h, session);
    expect(res.status).toBe(201);
    const arrival = res.body['arrival'] as Record<string, unknown>;
    expect(arrival['state']).toBe('ADMITTED');
    expect(arrival['mediaHandoff']).not.toBeNull();

    // The entry is recorded for the timeline (SC-001).
    const events = await findAuditEvents(h, {
      action: 'lobby.admitted',
      targetId: arrival['id'] as string,
    });
    expect(events.length).toBeGreaterThan(0);

    // No held arrival shows in the host queue.
    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    expect((queue.body['items'] as { id: string }[]).length).toBe(0);
  });

  it('a waiting-room-only action (lock) on an OPEN room → 409 ADMISSION_POLICY_OPEN', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    // Host present first (so the failure is the OPEN short-circuit, not no-host).
    await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/host-present`, {
      token: org.owner.accessToken,
    });
    const lock = await api(h, 'POST', `${arrivalsBase(org, meeting.id)}/room/lock`, {
      token: org.owner.accessToken,
    });
    expect(lock.status).toBe(409);
    expect(lock.body['code']).toBe('ADMISSION_POLICY_OPEN');
  });
});
