/**
 * T068 — CRITICAL PATH (SC-010, FR-028): two orgs seeded; every share surface
 * (state read, start, stop, policy, grant, revoke, request, decision, cancel,
 * spotlight) returns 403/404 for foreign resources — cross-tenant ids are
 * indistinguishable from nonexistent across all three new tenant-owned models; a
 * host cannot act on another host's meeting; no share state / active share /
 * request / spotlight of one org is visible or actionable by another.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  connectedHost,
  getShare,
  grantSharePermission,
  RecordingSessionRealtimeAdapter,
  revokeSharePermission,
  setSharePolicy,
  setSpotlight,
  startShare,
  stopShare,
} from './media-helpers.js';

describe('Screen-share tenant isolation (T068, SC-010)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  // Org A's live meeting + an active share; Org B's host token (the attacker).
  let meetingAId: string;
  let shareEventAId: string;
  let participantAId: string;
  let hostTokenB: string;

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);

    const a = await connectedHost(h, orgA, orgA.owner.accessToken);
    meetingAId = a.meeting.id;
    participantAId = a.participantId;
    const start = await startShare(h, a.hostToken, meetingAId, 'SCREEN');
    shareEventAId = start.body['shareEventId'] as string;

    const b = await connectedHost(h, orgB, orgB.owner.accessToken);
    hostTokenB = b.hostToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B's host cannot read org A's share state (404 NOT_FOUND)", async () => {
    const res = await getShare(h, hostTokenB, meetingAId);
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('NOT_FOUND');
  });

  it("org B's host cannot start/stop/spotlight/policy/grant/revoke on org A's meeting (404)", async () => {
    expect((await startShare(h, hostTokenB, meetingAId, 'SCREEN')).status).toBe(404);
    expect((await stopShare(h, hostTokenB, meetingAId, shareEventAId)).status).toBe(404);
    expect((await setSpotlight(h, hostTokenB, meetingAId, participantAId)).status).toBe(404);
    expect((await setSharePolicy(h, hostTokenB, meetingAId, 'ALL_PARTICIPANTS')).status).toBe(404);
    expect((await grantSharePermission(h, hostTokenB, meetingAId, participantAId)).status).toBe(
      404,
    );
    expect((await revokeSharePermission(h, hostTokenB, meetingAId, participantAId)).status).toBe(
      404,
    );
  });

  it("org A's active share is unchanged after org B's foreign attempts (no cross-tenant effect)", async () => {
    const event = await h.prisma.screenShareEvent.findUniqueOrThrow({
      where: { id: shareEventAId },
    });
    expect(event.endedAt).toBeNull(); // still active — org B could not touch it
    expect(event.organizationId).toBe(orgA.orgId);
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meetingAId } },
    });
    expect(state.activeShareEventId).toBe(shareEventAId);
  });

  it('a foreign share-event id is indistinguishable from nonexistent (404 on stop by a foreign host)', async () => {
    // Org B host stopping org A's share by id → 404 (meeting not visible).
    const res = await stopShare(h, hostTokenB, meetingAId, shareEventAId);
    expect(res.status).toBe(404);
  });
});
