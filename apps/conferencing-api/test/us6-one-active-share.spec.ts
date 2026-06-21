/**
 * T027 — US6 (CRITICAL PATH, SC-005, FR-014/FR-015/FR-016): the one-active-share
 * invariant under contention. Host takeover wins (prior ends taken_over, recorded);
 * a non-host start under the refuse policy is 409; a start while idle becomes the
 * single active share; re-share after end holds; the limit is configurable; near-
 * simultaneous starts resolve to a SINGLE winner. The room is NEVER observed with
 * two simultaneous shares (assert exactly 1 STARTED/TAKEN_OVER row with endedAt
 * IS NULL at every observable point).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  grantSharePermission,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('US6 one-active-share invariant (T027, SC-005)', () => {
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

  async function activeCount(meetingId: string): Promise<number> {
    return h.prisma.screenShareEvent.count({
      where: {
        meetingId,
        endedAt: null,
        eventType: { in: ['STARTED', 'TAKEN_OVER'] },
      },
    });
  }

  it('US6-AS1: host takeover wins — prior ends taken_over, single active, recorded', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const sharer = await joinParticipant(h, meeting, 'Granted Sharer');
    // Host grants the participant, who then starts a share.
    await grantSharePermission(h, hostToken, meeting.id, sharer.participantId);
    const participantStart = await startShare(h, sharer.sessionToken, meeting.id, 'SCREEN');
    expect(participantStart.status).toBe(201);
    const priorId = participantStart.body['shareEventId'] as string;
    expect(await activeCount(meeting.id)).toBe(1);

    // Host starts → takes over.
    const hostStart = await startShare(h, hostToken, meeting.id, 'WINDOW');
    expect(hostStart.status).toBe(201);
    expect(hostStart.body['replacedShareEventId']).toBe(priorId);
    expect(await activeCount(meeting.id)).toBe(1); // never two

    const prior = await h.prisma.screenShareEvent.findUniqueOrThrow({ where: { id: priorId } });
    expect(prior.endedAt).not.toBeNull();
    expect(prior.endReason).toBe('taken_over');

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const takenOver = await findAuditEvents(h, {
      action: 'screen_share.taken_over',
      targetId: session.id,
    });
    const stopped = await findAuditEvents(h, {
      action: 'screen_share.stopped',
      targetId: session.id,
    });
    expect(takenOver.length).toBeGreaterThanOrEqual(1);
    expect(stopped.length).toBeGreaterThanOrEqual(1);
  });

  it('US6-AS2: non-host start under refuse policy → 409 ANOTHER_PARTICIPANT_SHARING, prior unchanged', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const a = await joinParticipant(h, meeting, 'Sharer A');
    const b = await joinParticipant(h, meeting, 'Sharer B');
    await grantSharePermission(h, hostToken, meeting.id, a.participantId);
    await grantSharePermission(h, hostToken, meeting.id, b.participantId);

    const aStart = await startShare(h, a.sessionToken, meeting.id, 'SCREEN');
    expect(aStart.status).toBe(201);
    expect(await activeCount(meeting.id)).toBe(1);

    const bStart = await startShare(h, b.sessionToken, meeting.id, 'SCREEN');
    expect(bStart.status).toBe(409);
    expect(bStart.body['code']).toBe('ANOTHER_PARTICIPANT_SHARING');
    expect(await activeCount(meeting.id)).toBe(1); // still exactly the prior

    // The refusal is recorded (start_denied with reason another_sharing).
    const denied = await findAuditEvents(h, {
      action: 'screen_share.start_denied',
      targetId: meeting.id,
    });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('US6-AS3/AS4: start while idle → single active; re-share after end holds the invariant', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const start1 = await startShare(h, hostToken, meeting.id, 'SCREEN');
    expect(start1.body['replacedShareEventId']).toBeNull();
    expect(await activeCount(meeting.id)).toBe(1);

    await stopShare(h, hostToken, meeting.id);
    expect(await activeCount(meeting.id)).toBe(0);

    // Re-share after end: another authorized participant may start.
    const sharer = await joinParticipant(h, meeting, 'Reshare');
    await grantSharePermission(h, hostToken, meeting.id, sharer.participantId);
    const start2 = await startShare(h, sharer.sessionToken, meeting.id, 'TAB');
    expect(start2.status).toBe(201);
    expect(await activeCount(meeting.id)).toBe(1);
  });

  it('US6-AS5: maxConcurrentShares is read from ScreenShareState (seeded from env, default 1)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.maxConcurrentShares).toBe(1);
  });

  it('US6-AS6: near-simultaneous starts resolve to a single winner (never two)', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const a = await joinParticipant(h, meeting, 'Race A');
    const b = await joinParticipant(h, meeting, 'Race B');
    await grantSharePermission(h, hostToken, meeting.id, a.participantId);
    await grantSharePermission(h, hostToken, meeting.id, b.participantId);

    const [r1, r2] = await Promise.all([
      startShare(h, a.sessionToken, meeting.id, 'SCREEN'),
      startShare(h, b.sessionToken, meeting.id, 'SCREEN'),
    ]);
    const statuses = [r1.status, r2.status].sort();
    // Exactly one wins (201); the loser is refused (409) — never two winners.
    expect(statuses).toEqual([201, 409]);
    expect(await activeCount(meeting.id)).toBe(1);
  });
});
