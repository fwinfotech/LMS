/**
 * T025 — FR-027/R9: the owned-capability loop with 003. Admit a participant and
 * mint a media token, then leave → the ParticipantMediaState row is DISCONNECTED,
 * ParticipantMediaState.droppedAt set AND the corresponding LobbyArrival.droppedAt
 * set; a fresh 003 begin-arrival with the same token fast-paths to READMISSION
 * (003's tryReadmission), after which a re-mint succeeds. This is the R9 proof
 * that 004 produces the droppedAt that 003 reserved.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { beginArrival } from './lobby-helpers.js';
import {
  admittedParticipant,
  connectSession,
  leaveSession,
  mintMediaToken,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('Media droppedAt → 003 re-admission loop (T025, FR-027/R9)', () => {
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

  it('leave sets ParticipantMediaState.droppedAt AND LobbyArrival.droppedAt; rejoin fast-paths to READMISSION', async () => {
    const { meeting, sessionToken } = await admittedParticipant(
      h,
      org,
      org.owner.accessToken,
      'Loop Client',
    );
    await mintMediaToken(h, sessionToken);
    await connectSession(h, sessionToken, meeting.id);

    // The arrival is ADMITTED before the drop.
    const arrivalBefore = await h.prisma.lobbyArrival.findFirstOrThrow({
      where: { meetingId: meeting.id, claimedDisplayName: 'Loop Client' },
    });
    expect(arrivalBefore.state).toBe('ADMITTED');
    expect(arrivalBefore.droppedAt).toBeNull();

    // Clean leave.
    const left = await leaveSession(h, sessionToken, meeting.id);
    expect(left.status).toBe(204);

    const mediaRow = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id }, displayName: 'Loop Client' },
    });
    expect(mediaRow.connectionState).toBe('DISCONNECTED');
    expect(mediaRow.droppedAt).not.toBeNull();
    expect(mediaRow.leftAt).not.toBeNull();

    // R9: the matching LobbyArrival.droppedAt was set by 004.
    const arrivalAfter = await h.prisma.lobbyArrival.findUniqueOrThrow({
      where: { id: arrivalBefore.id },
    });
    expect(arrivalAfter.droppedAt).not.toBeNull();

    // 003's tryReadmission fast-path re-activates the SAME arrival as READMISSION.
    const rejoin = await beginArrival(h, sessionToken);
    expect(rejoin.status).toBe(201);
    const rejoinArrival = rejoin.body['arrival'] as {
      id: string;
      state: string;
      readmission: boolean;
    };
    expect(rejoinArrival.id).toBe(arrivalBefore.id);
    expect(rejoinArrival.state).toBe('ADMITTED');
    expect(rejoinArrival.readmission).toBe(true);

    // A re-mint now succeeds (the participant is admitted again).
    const remint = await mintMediaToken(h, sessionToken);
    expect(remint.status).toBe(201);
  });
});
