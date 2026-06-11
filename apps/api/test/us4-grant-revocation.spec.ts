/**
 * T081 — US4: pre-screening grant CRUD + revocation (FR-019b, FR-025a, FR-032).
 * Grant/list/revoke (lobby:policy:manage); a duplicate live grant → 409
 * INVALID_LOBBY_STATE; a non-member assistant → 400; granted/revoked audited;
 * after revoke the assistant's queue action → PRESCREEN_NOT_GRANTED; tenant
 * isolation (org B cannot touch org A's grants → 404).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  arrivalsBase,
  beginArrival,
  createWaitingRoomMeeting,
  participantSession,
} from './lobby-helpers.js';
import { randomUUID } from 'node:crypto';
import {
  createMeeting,
} from './meetings-helpers.js';

describe('US4 — grant CRUD + revocation + tenant isolation (T081)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('grant → list; a duplicate live grant → 409; granted/revoked audited; revoke ends authority', async () => {
    const meeting = await createWaitingRoomMeeting(h, orgA, orgA.owner.accessToken);
    const assistant = await seedMemberWithSession(h, orgA.orgId, 'ASSISTANT');
    const base = `${arrivalsBase(orgA, meeting.id)}/prescreening-grants`;

    const grant = await api(h, 'POST', base, {
      token: orgA.owner.accessToken,
      body: { assistantAccountId: assistant.accountId },
    });
    expect(grant.status).toBe(201);
    const grantId = (grant.body['grant'] as { id: string }).id;
    expect(
      (await findAuditEvents(h, { action: 'lobby.prescreen_granted', targetId: grantId }))
        .length,
    ).toBeGreaterThan(0);

    // A duplicate live grant is a 409 INVALID_LOBBY_STATE.
    const dup = await api(h, 'POST', base, {
      token: orgA.owner.accessToken,
      body: { assistantAccountId: assistant.accountId },
    });
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('INVALID_LOBBY_STATE');

    const list = await api(h, 'GET', base, { token: orgA.owner.accessToken });
    expect((list.body['items'] as unknown[]).length).toBe(1);

    // The granted assistant can act before revoke.
    const session = await participantSession(h, meeting, 'Before Revoke');
    const arrivalId = (await beginArrival(h, session)).body['arrival'] as { id: string };
    const queueBefore = await api(
      h,
      'GET',
      `${arrivalsBase(orgA, meeting.id)}/arrivals`,
      { token: assistant.accessToken },
    );
    expect(queueBefore.status).toBe(200);

    // Revoke → authority ends immediately.
    const revoke = await api(h, 'DELETE', `${base}/${grantId}`, {
      token: orgA.owner.accessToken,
    });
    expect(revoke.status).toBe(204);
    expect(
      (await findAuditEvents(h, { action: 'lobby.prescreen_revoked', targetId: grantId }))
        .length,
    ).toBeGreaterThan(0);

    const admitAfter = await api(
      h,
      'POST',
      `${arrivalsBase(orgA, meeting.id)}/arrivals/${arrivalId.id}/admit`,
      { token: assistant.accessToken },
    );
    expect(admitAfter.status).toBe(403);
    expect(admitAfter.body['code']).toBe('PRESCREEN_NOT_GRANTED');
  });

  it('a non-ACTIVE-member assistant id → 400 VALIDATION_FAILED', async () => {
    const meeting = await createWaitingRoomMeeting(h, orgA, orgA.owner.accessToken);
    const res = await api(
      h,
      'POST',
      `${arrivalsBase(orgA, meeting.id)}/prescreening-grants`,
      { token: orgA.owner.accessToken, body: { assistantAccountId: randomUUID() } },
    );
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('VALIDATION_FAILED');
  });

  it('tenant isolation: org B cannot read/mutate org A grants (404)', async () => {
    const meetingA = await createWaitingRoomMeeting(h, orgA, orgA.owner.accessToken);
    const assistantA = await seedMemberWithSession(h, orgA.orgId, 'ASSISTANT');
    const grant = await api(
      h,
      'POST',
      `${arrivalsBase(orgA, meetingA.id)}/prescreening-grants`,
      { token: orgA.owner.accessToken, body: { assistantAccountId: assistantA.accountId } },
    );
    const grantId = (grant.body['grant'] as { id: string }).id;

    // Org B with its own meeting but org A's grant id → 404.
    const meetingB = await createMeeting(h, orgB, orgB.owner.accessToken, {
      type: 'INSTANT',
      title: 'B meeting',
      durationMinutes: 30,
    });
    const foreign = await api(
      h,
      'DELETE',
      `${arrivalsBase(orgB, meetingB.id)}/prescreening-grants/${grantId}`,
      { token: orgB.owner.accessToken },
    );
    expect(foreign.status).toBe(404);
  });
});
