/**
 * T053 — deferred-dependency seam (Article XIV exception, plan "Audit storage"
 * row). Asserts lobby.* events flow through the EXISTING AuditRecorder/AuditPort
 * into the 009-shaped AuditEvent table, proving feature 009 will only harden
 * storage, not re-route emission. Mirrors meeting-audit-recorder-seam.spec.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';

describe('Lobby audit-recorder seam (T053)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a lobby event is written to the AuditEvent table via the shared recorder', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const session = await participantSession(h, meeting, 'Seam Client');
    const arrival = (await beginArrival(h, session)).body['arrival'] as { id: string };

    const row = await h.prisma.auditEvent.findFirst({
      where: { action: 'lobby.arrival_waiting', targetId: arrival.id },
    });
    expect(row).not.toBeNull();
    expect(row?.actorType).toBe('GUEST');
    expect(row?.organizationId).toBe(org.orgId);
    expect(row?.targetType).toBe('LobbyArrival');
    expect(typeof row?.correlationId).toBe('string');
    expect(row?.createdAt).toBeInstanceOf(Date);
  });
});
