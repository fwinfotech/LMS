/**
 * T082 — SC-011 (CRITICAL PATH): tenant isolation across every media surface.
 * Two orgs seeded; the staff roster read returns 404 for a foreign meeting, and
 * a guest/host session token from org A can never reach org B's media session
 * (the org-namespaced roomName + one-room-scoped grant make one org's session
 * unreachable by another, FR-029, Article VII).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  admittedParticipant,
  connectSession,
  mintMediaToken,
  readStaffRoster,
} from './media-helpers.js';

describe('Media tenant isolation (T082, SC-011)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let meetingAId: string;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);

    const a = await admittedParticipant(h, orgA, orgA.owner.accessToken, 'A Client');
    meetingAId = a.meeting.id;
    await mintMediaToken(h, a.sessionToken);
    await connectSession(h, a.sessionToken, meetingAId);
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B owner addressing org A's :orgId roster → 404 (foreign org)", async () => {
    const res = await readStaffRoster(h, orgA, meetingAId, orgB.owner.accessToken);
    expect(res.status).toBe(404);
  });

  it("org B (own :orgId) reading org A's meeting roster → 404 (not visible)", async () => {
    const res = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/session/${meetingAId}/roster`,
      { token: orgB.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it("org A owner reads org A's roster successfully (the positive control)", async () => {
    const res = await readStaffRoster(h, orgA, meetingAId, orgA.owner.accessToken);
    expect(res.status).toBe(200);
    expect((res.body['roster'] as unknown[]).length).toBe(1);
    expect(res.body['connectedCount']).toBe(1);
  });

  it('a PARTICIPANT member (no session:read) → 403 PERMISSION_DENIED on the staff roster', async () => {
    const participant = await seedMemberWithSession(h, orgA.orgId, 'PARTICIPANT');
    const res = await readStaffRoster(h, orgA, meetingAId, participant.accessToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it("a HOST member reading another host's meeting roster → 404 (own-meeting scope)", async () => {
    // A second HOST in org A who does not own meeting A.
    const otherHost = await seedMemberWithSession(h, orgA.orgId, 'HOST');
    const res = await readStaffRoster(h, orgA, meetingAId, otherHost.accessToken);
    expect(res.status).toBe(404);
  });

  it('a guest session for a foreign meeting cannot read its room (token org-scoped)', async () => {
    const b = await admittedParticipant(h, orgB, orgB.owner.accessToken, 'B Client');
    // Org B's session token addressing org A's meeting → 404 (meeting not in B's org).
    const res = await api(h, 'GET', `/session/${meetingAId}/room`, {
      token: b.sessionToken,
    });
    expect(res.status).toBe(404);
  });
});
