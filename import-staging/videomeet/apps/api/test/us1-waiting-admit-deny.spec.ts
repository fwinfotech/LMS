/**
 * T024 — US1: held waiting room + per-person admit/deny (FR-001, FR-006..FR-008,
 * FR-020, FR-021). A valid arrival is held WAITING (never connected) until an
 * explicit decision; the host queue shows name/reason/invite/wait + a "someone
 * waiting" intent; admit → ADMITTED with a media handoff seam (no SFU token);
 * deny → DENIED. Every action is audited.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LOBBY_NOTIFICATION_PORT,
} from '../src/lobby/lobby-notification.port.js';
import { LOBBY_REALTIME_PORT } from '../src/lobby/lobby-realtime.port.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  RecordingLobbyNotificationAdapter,
  RecordingLobbyRealtimeAdapter,
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
  readQueue,
} from './lobby-helpers.js';

describe('US1 — waiting room + admit/deny (T024)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingLobbyRealtimeAdapter();
  const notifications = new RecordingLobbyNotificationAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: LOBBY_REALTIME_PORT, useValue: realtime },
        { provide: LOBBY_NOTIFICATION_PORT, useValue: notifications },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS1: arrival is held WAITING, not connected, lobby.arrival_waiting audited', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Client A');

    const res = await beginArrival(h, session, 'Follow-up appointment');
    expect(res.status).toBe(201);
    const arrival = res.body['arrival'] as Record<string, unknown>;
    expect(arrival['state']).toBe('WAITING');
    expect(arrival['positionInQueue']).toBe(1);
    expect(arrival['mediaHandoff']).toBeNull(); // NOT connected (SC-001)
    expect(arrival['reasonForVisit']).toBe('Follow-up appointment');

    const events = await findAuditEvents(h, {
      action: 'lobby.arrival_waiting',
      targetId: arrival['id'] as string,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('GUEST');
  });

  it('US1-AS2: host queue shows name/reason/invite/wait + someoneWaiting intent', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Asha');
    const begin = await beginArrival(h, session, 'Anxiety follow-up');
    const arrivalId = (begin.body['arrival'] as { id: string }).id;

    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    expect(queue.status).toBe(200);
    const items = queue.body['items'] as Record<string, unknown>[];
    const row = items.find((i) => i['id'] === arrivalId);
    expect(row).toBeDefined();
    expect(row?.['claimedDisplayName']).toBe('Asha');
    expect(row?.['reasonForVisit']).toBe('Anxiety follow-up');
    expect(row?.['inviteStatus']).toBe('UNKNOWN');
    expect(typeof row?.['waitingMs']).toBe('number');
    expect(row?.['intakeSummary']).toBeNull(); // host projection, null when unavailable
    expect(queue.body['room']).toBeDefined();

    // The "someone waiting" intent fired (recording binding).
    expect(notifications.intents.some((n) => n.arrivalId === arrivalId)).toBe(true);
    // A realtime arrivalWaiting delta was published.
    expect(realtime.waiting.some((w) => w.delta.hostView.id === arrivalId)).toBe(true);
  });

  it('US1-AS3: admit → ADMITTED, media handoff, removed from queue, audited', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Client C');
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;

    const admit = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId}/admit`,
      { token: org.owner.accessToken },
    );
    expect(admit.status).toBe(200);
    const admitted = admit.body['arrival'] as Record<string, unknown>;
    expect(admitted['state']).toBe('ADMITTED');

    // Removed from the default (WAITING) queue.
    const queue = await readQueue(h, org, meeting.id, org.owner.accessToken);
    const stillThere = (queue.body['items'] as { id: string }[]).some(
      (i) => i.id === arrivalId,
    );
    expect(stillThere).toBe(false);

    // The waiting person now sees a media handoff (the 004 seam — no SFU token).
    const me = await api(h, 'GET', '/lobby/arrivals/me', { token: session });
    const selfArrival = me.body['arrival'] as Record<string, unknown>;
    expect(selfArrival['state']).toBe('ADMITTED');
    expect(selfArrival['mediaHandoff']).not.toBeNull();
    expect((selfArrival['mediaHandoff'] as { meetingId: string }).meetingId).toBe(meeting.id);

    const events = await findAuditEvents(h, {
      action: 'lobby.admitted',
      targetId: arrivalId,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.oldValue).toMatchObject({ state: 'WAITING' });
    expect(events[0]?.newValue).toMatchObject({ state: 'ADMITTED' });
  });

  it('US1-AS4: deny → DENIED, not connected, lobby.denied audited', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Client D');
    const begin = await beginArrival(h, session);
    const arrivalId = (begin.body['arrival'] as { id: string }).id;

    const deny = await api(
      h,
      'POST',
      `${arrivalsBase(org, meeting.id)}/arrivals/${arrivalId}/deny`,
      { token: org.owner.accessToken, body: { reason: 'Wrong appointment time' } },
    );
    expect(deny.status).toBe(200);
    expect((deny.body['arrival'] as { state: string }).state).toBe('DENIED');

    const me = await api(h, 'GET', '/lobby/arrivals/me', { token: session });
    const self = me.body['arrival'] as Record<string, unknown>;
    expect(self['state']).toBe('DENIED');
    expect(self['mediaHandoff']).toBeNull();

    const events = await findAuditEvents(h, {
      action: 'lobby.denied',
      targetId: arrivalId,
    });
    expect(events).toHaveLength(1);
  });
});
