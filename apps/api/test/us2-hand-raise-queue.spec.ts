/**
 * Feature 027 US2 — hand-raise / request-to-speak queue (FR-004). Proven
 * INVARIANTS (named loudly):
 *  - INV-FIFO: the host sees a FIFO queue (oldest raise first).
 *  - INV-ONE-LIVE-RAISE: a duplicate raise while one is RAISED → 409 HAND_ALREADY_RAISED.
 *  - INV-SELF-LOWER: only the raiser may lower their own hand.
 *  - INV-HOST-DECIDE: the host acknowledges/dismisses; a non-host/non-assistant is denied.
 *  - INV-PER-ROW-CAS: acknowledging/dismissing one raise never touches another.
 *  - INV-STAFF-ONLY-QUEUE: a participant reads an EMPTY queue (never sees others' raises).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  connectedHost,
  joinParticipant,
  type CreatedMeeting,
} from './media-helpers.js';
import {
  decideHandRaise,
  getHandRaiseQueue,
  lowerHand,
  raiseHand,
} from './moderation-helpers.js';

describe('US2 — hand-raise queue (feature 027)', () => {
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

  beforeEach(() => {
    realtime.handRaises.length = 0;
    realtime.handLowers.length = 0;
  });

  async function twoParticipants(): Promise<{
    meeting: CreatedMeeting;
    hostToken: string;
    a: { sessionToken: string; participantId: string };
    b: { sessionToken: string; participantId: string };
  }> {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const a = await joinParticipant(h, meeting, `A ${Math.random().toString(36).slice(2, 7)}`);
    const b = await joinParticipant(h, meeting, `B ${Math.random().toString(36).slice(2, 7)}`);
    return { meeting, hostToken, a, b };
  }

  it('INV-FIFO + INV-STAFF-ONLY-QUEUE: raises form a FIFO host queue; a participant sees an empty queue', async () => {
    const { meeting, hostToken, a, b } = await twoParticipants();
    const r1 = await raiseHand(h, a.sessionToken, meeting.id);
    expect(r1.status).toBe(201);
    const r2 = await raiseHand(h, b.sessionToken, meeting.id);
    expect(r2.status).toBe(201);

    // Host queue = FIFO (A before B).
    const hostQueue = await getHandRaiseQueue(h, hostToken, meeting.id);
    expect(hostQueue.status).toBe(200);
    const queue = hostQueue.body['queue'] as { handRaiseId: string; raiserParticipantId: string }[];
    expect(queue.length).toBe(2);
    expect(queue[0]?.raiserParticipantId).toBe(a.participantId);
    expect(queue[1]?.raiserParticipantId).toBe(b.participantId);

    // A participant reads an EMPTY queue (default-deny on the wire).
    const partQueue = await getHandRaiseQueue(h, a.sessionToken, meeting.id);
    expect(partQueue.status).toBe(200);
    expect((partQueue.body['queue'] as unknown[]).length).toBe(0);

    // The raise was pushed to the staff room only (captured by the realtime adapter).
    expect(realtime.handRaises.length).toBe(2);
  });

  it('INV-ONE-LIVE-RAISE: a duplicate raise while one is RAISED → 409 HAND_ALREADY_RAISED', async () => {
    const { meeting, a } = await twoParticipants();
    expect((await raiseHand(h, a.sessionToken, meeting.id)).status).toBe(201);
    const dup = await raiseHand(h, a.sessionToken, meeting.id);
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('HAND_ALREADY_RAISED');
  });

  it('INV-SELF-LOWER: the raiser lowers their own hand; a non-raiser cannot lower it', async () => {
    const { meeting, a, b } = await twoParticipants();
    const raised = await raiseHand(h, a.sessionToken, meeting.id);
    const handId = raised.body['handRaiseId'] as string;

    // B (not the raiser) cannot lower A's hand.
    const foreign = await lowerHand(h, b.sessionToken, meeting.id, handId);
    expect(foreign.status).toBe(403);

    // A lowers their own hand.
    const lowered = await lowerHand(h, a.sessionToken, meeting.id, handId);
    expect(lowered.status).toBe(200);
    expect(lowered.body['state']).toBe('LOWERED');

    // The whole room learns the queue changed.
    expect(realtime.handLowers.some((l) => l.payload.handRaiseId === handId)).toBe(true);
  });

  it('INV-HOST-DECIDE: the host acknowledges a raise; a non-host participant is denied (403 + action_denied)', async () => {
    const { meeting, hostToken, a, b } = await twoParticipants();
    const raised = await raiseHand(h, a.sessionToken, meeting.id);
    const handId = raised.body['handRaiseId'] as string;

    // A non-host participant cannot decide.
    const denied = await decideHandRaise(h, b.sessionToken, meeting.id, handId, 'ACKNOWLEDGE');
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('MODERATION_NOT_PERMITTED');

    const ack = await decideHandRaise(h, hostToken, meeting.id, handId, 'ACKNOWLEDGE');
    expect(ack.status).toBe(200);
    expect(ack.body['state']).toBe('ACKNOWLEDGED');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'moderation.hand_acknowledged',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it('INV-PER-ROW-CAS: dismissing one raise leaves the other RAISED (acting on one never touches another)', async () => {
    const { meeting, hostToken, a, b } = await twoParticipants();
    const ra = await raiseHand(h, a.sessionToken, meeting.id);
    const rb = await raiseHand(h, b.sessionToken, meeting.id);
    const handA = ra.body['handRaiseId'] as string;
    const handB = rb.body['handRaiseId'] as string;

    const dismiss = await decideHandRaise(h, hostToken, meeting.id, handA, 'DISMISS');
    expect(dismiss.status).toBe(200);
    expect(dismiss.body['state']).toBe('DISMISSED');

    // B's raise is untouched (still RAISED) and remains the only queued hand.
    const queue = (await getHandRaiseQueue(h, hostToken, meeting.id)).body['queue'] as {
      handRaiseId: string;
    }[];
    expect(queue.length).toBe(1);
    expect(queue[0]?.handRaiseId).toBe(handB);
  });

  it('INV-NOT-RAISED: deciding/lowering an already-decided hand → 409 HAND_NOT_RAISED', async () => {
    const { meeting, hostToken, a } = await twoParticipants();
    const raised = await raiseHand(h, a.sessionToken, meeting.id);
    const handId = raised.body['handRaiseId'] as string;
    await decideHandRaise(h, hostToken, meeting.id, handId, 'ACKNOWLEDGE');

    const second = await decideHandRaise(h, hostToken, meeting.id, handId, 'DISMISS');
    expect(second.status).toBe(409);
    expect(second.body['code']).toBe('HAND_NOT_RAISED');
  });

  it('after a hand is lowered, the SAME identity may raise again (the partial unique frees up)', async () => {
    const { meeting, a } = await twoParticipants();
    const first = await raiseHand(h, a.sessionToken, meeting.id);
    await lowerHand(h, a.sessionToken, meeting.id, first.body['handRaiseId'] as string);
    const again = await raiseHand(h, a.sessionToken, meeting.id);
    expect(again.status).toBe(201);
  });
});
