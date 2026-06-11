/**
 * T073 — FR-005, R12: the idle sweeper. A WAITING arrival whose lastSeenAt is
 * older than LOBBY_WAITING_IDLE_SEC is swept to LEFT (guarded updateMany,
 * exactly-once under a double tick), lobby.left audited, a realtime arrivalLeft
 * delta published; a live participant (recent lastSeenAt) is not swept, and
 * GET /lobby/arrivals/me refreshes lastSeenAt.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LobbyIdleSweeper } from '../src/lobby/lobby-idle.sweeper.js';
import { LOBBY_REALTIME_PORT } from '../src/lobby/lobby-realtime.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  RecordingLobbyRealtimeAdapter,
  beginArrival,
  createWaitingRoomMeeting,
  ownStatus,
  participantSession,
} from './lobby-helpers.js';

describe('Lobby idle sweeper (T073, FR-005/R12)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingLobbyRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [{ provide: LOBBY_REALTIME_PORT, useValue: realtime }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('sweeps a stale WAITING arrival to LEFT (exactly-once), audits + publishes', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Idle One');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    // Backdate lastSeenAt well beyond the idle threshold.
    await h.prisma.lobbyArrival.update({
      where: { id: arrivalId.id },
      data: { lastSeenAt: new Date(Date.now() - 3_600_000) },
    });

    const sweeper = h.app.get(LobbyIdleSweeper);
    const swept1 = await sweeper.sweep();
    expect(swept1).toBeGreaterThanOrEqual(1);

    const row = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: arrivalId.id },
    });
    expect(row.state).toBe('LEFT');

    // Exactly-once: a second tick does not re-sweep this row.
    const before = await h.prisma.auditEvent.count({
      where: { action: 'lobby.left', targetId: arrivalId.id },
    });
    await sweeper.sweep();
    const after = await h.prisma.auditEvent.count({
      where: { action: 'lobby.left', targetId: arrivalId.id },
    });
    expect(after).toBe(before);

    const events = await findAuditEvents(h, {
      action: 'lobby.left',
      targetId: arrivalId.id,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('SYSTEM');
    expect(realtime.left.some((l) => l.arrivalId === arrivalId.id)).toBe(true);
  });

  it('does not sweep a live participant; me-poll refreshes lastSeenAt', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Live One');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };

    // The me-poll refreshes lastSeenAt to now.
    await ownStatus(h, session);
    const sweeper = h.app.get(LobbyIdleSweeper);
    await sweeper.sweep();

    const row = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: arrivalId.id },
    });
    expect(row.state).toBe('WAITING'); // not swept
  });
});
