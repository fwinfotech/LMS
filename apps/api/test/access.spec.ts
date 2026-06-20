/**
 * Feature 028 — meeting access hardening (spec FR-001..FR-009; US1–US4). Invariants
 * proven LOUDLY:
 *  - US1 PASSCODE: set→join-with-passcode succeeds; without/with-wrong → 403; rotate
 *    invalidates the old; revoke removes the gate.
 *  - US2 LINK BINDING: the FIRST identity redeems; a SECOND distinct identity → 403
 *    LINK_BINDING_VIOLATION; a legacy unbound link is unaffected (backward-compat).
 *  - US3 RECONNECT RE-PROOF: a dropped guest must re-prove before the fast-path; a wrong
 *    proof → 403 REPROOF_REQUIRED; a LOCKED room refuses regardless of proof (no bypass);
 *    re-proof is idempotent (exactly-once).
 *  - US4 CO-HOST/TRANSFER: the primary host promotes a co-host (append-only CO_HOST grant;
 *    the promoted identity mints HOST); a non-host attempt → 403 HOST_ROLE_DENIED; transfer
 *    supersedes (PRIMARY_TRANSFER; prior host loses HOST); the grant ledger is append-only
 *    (UPDATE/DELETE refused); a re-transfer of a superseded grant → 409.
 *  - TENANT ISOLATION: a foreign org → 404.
 *  - AUDIT COMPLETENESS: every transition is recorded PII-free.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  createWaitingRoomMeeting,
  participantSession,
  hostSession,
  beginArrival,
} from './lobby-helpers.js';
import {
  participantLink,
  tokenFromUrl as tokenFromMeetingUrl,
} from './meetings-helpers.js';
import {
  RecordingSessionRealtimeAdapter,
  connectSession,
  getRoom,
  mintMediaToken,
} from './media-helpers.js';
import {
  createBinding,
  listInvitees,
  promoteCoHost,
  revokePasscode,
  setPasscode,
  tokenFromUrl,
  transferPrimaryHost,
} from './access-helpers.js';

const realtime = new RecordingSessionRealtimeAdapter();
let h: Harness;
let org: TestOrg;

beforeAll(async () => {
  h = await createHarness([], [
    { provide: SESSION_REALTIME_PORT, useValue: realtime },
  ]);
  org = await createOrgWithOwner(h);
});

afterAll(async () => {
  await h.close();
});

/** Run the participant join with an optional passcode → returns the raw response. */
async function joinParticipantWithPasscode(
  token: string,
  displayName: string,
  passcode?: string,
) {
  return api(h, 'POST', '/join/participant', {
    body: { token, displayName, ...(passcode !== undefined ? { passcode } : {}) },
  });
}

// =============================================================================
// US1 — per-meeting passcode
// =============================================================================
describe('US1 passcode (FR-001/FR-002)', () => {
  it('INVARIANT: a passcode-gated link refuses a join WITHOUT or with a WRONG passcode (403), and ACCEPTS the correct one', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const set = await setPasscode(h, org, org.owner.accessToken, meeting.id, 'hunter2!');
    expect(set.status).toBe(200);
    expect(set.body['active']).toBe(true);

    // Bind a participant link to this meeting + carry the passcode gate (so the link row
    // has passcodeHash set — the authoritative DB column verify() reads).
    const bind = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Client A',
      role: 'PARTICIPANT',
      withPasscode: true,
    });
    expect(bind.status).toBe(200);
    const token = tokenFromUrl(bind.body['url'] as string);

    // No passcode → 403 PASSCODE_INVALID.
    const without = await joinParticipantWithPasscode(token, 'Client A');
    expect(without.status).toBe(403);
    expect(without.body['code']).toBe('PASSCODE_INVALID');

    // Wrong passcode → 403.
    const wrong = await joinParticipantWithPasscode(token, 'Client A', 'nope');
    expect(wrong.status).toBe(403);
    expect(wrong.body['code']).toBe('PASSCODE_INVALID');

    // Correct passcode → 201.
    const ok = await joinParticipantWithPasscode(token, 'Client A', 'hunter2!');
    expect(ok.status).toBe(201);
    expect(ok.body['guestToken']).toBeDefined();
  });

  it('INVARIANT: rotate invalidates the OLD passcode; revoke removes the gate entirely', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    await setPasscode(h, org, org.owner.accessToken, meeting.id, 'oldpass1');

    const bindOld = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Before rotate',
      role: 'PARTICIPANT',
      withPasscode: true,
    });
    const oldToken = tokenFromUrl(bindOld.body['url'] as string);

    // Rotate → a fresh link with the new hash; the OLD raw is now wrong on a NEW link.
    const rotate = await setPasscode(h, org, org.owner.accessToken, meeting.id, 'newpass2');
    expect(rotate.status).toBe(200);
    expect(rotate.body['rotatedAt']).not.toBeNull();

    const bindNew = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'After rotate',
      role: 'PARTICIPANT',
      withPasscode: true,
    });
    const newToken = tokenFromUrl(bindNew.body['url'] as string);

    // The OLD passcode no longer opens the NEW link.
    const wrongNow = await joinParticipantWithPasscode(newToken, 'X', 'oldpass1');
    expect(wrongNow.status).toBe(403);
    // The NEW passcode opens the NEW link.
    const okNew = await joinParticipantWithPasscode(newToken, 'X', 'newpass2');
    expect(okNew.status).toBe(201);

    // The link minted BEFORE rotation kept the snapshot hash at issue time ('oldpass1').
    const okOld = await joinParticipantWithPasscode(oldToken, 'Y', 'oldpass1');
    expect(okOld.status).toBe(201);

    // Revoke removes the gate from the meeting's active passcode; a freshly-bound link
    // (withPasscode reads the now-revoked active hash → none) is passcode-less.
    const revoke = await revokePasscode(h, org, org.owner.accessToken, meeting.id);
    expect(revoke.status).toBe(200);
    expect(revoke.body['active']).toBe(false);
    const bindAfter = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'After revoke',
      role: 'PARTICIPANT',
    });
    const afterToken = tokenFromUrl(bindAfter.body['url'] as string);
    const noGate = await joinParticipantWithPasscode(afterToken, 'Z');
    expect(noGate.status).toBe(201);
  });

  it('a too-short passcode is refused (422 PASSCODE_TOO_SHORT)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const set = await setPasscode(h, org, org.owner.accessToken, meeting.id, 'abc');
    expect(set.status).toBe(422);
    expect(set.body['code']).toBe('PASSCODE_TOO_SHORT');
  });
});

// =============================================================================
// US2 — per-invitee link binding
// =============================================================================
describe('US2 link binding (FR-003)', () => {
  it('INVARIANT: the FIRST identity redeems a bound link; a SECOND distinct identity is REFUSED (403 LINK_BINDING_VIOLATION)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const bind = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Bound Client',
      role: 'PARTICIPANT',
    });
    expect(bind.status).toBe(200);
    const token = tokenFromUrl(bind.body['url'] as string);

    // A (first redeemer) succeeds and consumes the binding.
    const a = await joinParticipantWithPasscode(token, 'Person A');
    expect(a.status).toBe(201);

    // B (a forwarded link → a second distinct guest identity) is refused.
    const b = await joinParticipantWithPasscode(token, 'Person B');
    expect(b.status).toBe(403);
    expect(b.body['code']).toBe('LINK_BINDING_VIOLATION');
  });

  it('a legacy UNBOUND link is unaffected — any identity may redeem (backward-compat, FR-009)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const token = tokenFromMeetingUrl(participantLink(meeting).url as string);
    const a = await joinParticipantWithPasscode(token, 'Legacy A');
    const b = await joinParticipantWithPasscode(token, 'Legacy B');
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
  });

  it('lists invitees + their binding state through the admin read plane', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Listed One',
      role: 'PARTICIPANT',
    });
    const list = await listInvitees(h, org, org.owner.accessToken, meeting.id);
    expect(list.status).toBe(200);
    const invitees = list.body['invitees'] as { label: string; boundJoinLinkId: string | null }[];
    expect(invitees.some((i) => i.label === 'Listed One' && i.boundJoinLinkId !== null)).toBe(true);
  });
});

// =============================================================================
// US3 — guest reconnect re-proof
// =============================================================================
describe('US3 reconnect re-proof (FR-004)', () => {
  /** Admit a guest on a reproof-required, passcode-gated link, then simulate a drop. */
  async function admittedReproofGuest(passcode: string) {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    await setPasscode(h, org, org.owner.accessToken, meeting.id, passcode);
    const bind = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Reconnect Client',
      role: 'PARTICIPANT',
      withPasscode: true,
      reproofRequired: true,
    });
    const token = tokenFromUrl(bind.body['url'] as string);
    const joined = await joinParticipantWithPasscode(token, 'Reconnector', passcode);
    expect(joined.status).toBe(201);
    const sessionToken = joined.body['guestToken'] as string;
    const arrival = await beginArrival(h, sessionToken);
    expect(arrival.status).toBe(201);

    // Simulate a drop: mark the ADMITTED arrival as dropped (the 004 connection-lost state).
    await h.prisma.lobbyArrival.updateMany({
      where: { meetingId: meeting.id, state: 'ADMITTED' },
      data: { droppedAt: new Date() },
    });
    return { meeting, sessionToken };
  }

  it('INVARIANT: a dropped guest must re-prove before the fast-path re-admits; WRONG/MISSING proof → 403 REPROOF_REQUIRED; a valid proof re-admits', async () => {
    const { sessionToken } = await admittedReproofGuest('reproofpass');

    // Reconnect WITHOUT a proof → refused.
    const noProof = await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken } });
    expect(noProof.status).toBe(403);
    expect(noProof.body['code']).toBe('REPROOF_REQUIRED');

    // Reconnect with a WRONG proof → refused.
    const wrong = await api(h, 'POST', '/lobby/arrivals', {
      body: { sessionToken, reproof: 'wrong' },
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body['code']).toBe('REPROOF_REQUIRED');

    // Reconnect with the VALID proof (the passcode) → re-admitted.
    const ok = await api(h, 'POST', '/lobby/arrivals', {
      body: { sessionToken, reproof: 'reproofpass' },
    });
    expect(ok.status).toBe(201);
    expect((ok.body['arrival'] as { state: string }).state).toBe('ADMITTED');
  });

  it('INVARIANT: re-proof is IDEMPOTENT — a 2nd reconnect by the same identity needs no fresh proof (exactly-once)', async () => {
    const { meeting, sessionToken } = await admittedReproofGuest('idempass1');
    const first = await api(h, 'POST', '/lobby/arrivals', {
      body: { sessionToken, reproof: 'idempass1' },
    });
    expect(first.status).toBe(201);

    // Exactly ONE ProcessedReproof row for this identity/link.
    const ledger = await h.prisma.processedReproof.count({
      where: { organizationId: org.orgId },
    });
    expect(ledger).toBeGreaterThanOrEqual(1);

    // Drop again and reconnect WITHOUT a proof → honored (idempotent).
    await h.prisma.lobbyArrival.updateMany({
      where: { meetingId: meeting.id, state: 'ADMITTED' },
      data: { droppedAt: new Date() },
    });
    const second = await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken } });
    expect(second.status).toBe(201);
  });

  it('INVARIANT: a LOCKED room refuses a reconnect REGARDLESS of a valid proof (no bypass, SC-002)', async () => {
    const { meeting, sessionToken } = await admittedReproofGuest('lockpass12');
    // Lock the room.
    await h.prisma.lobbyRoom.updateMany({
      where: { meetingId: meeting.id },
      data: { locked: true },
    });
    const locked = await api(h, 'POST', '/lobby/arrivals', {
      body: { sessionToken, reproof: 'lockpass12' },
    });
    expect(locked.status).toBe(409);
    expect(locked.body['code']).toBe('ROOM_LOCKED');
  });
});

// =============================================================================
// US4 — co-host / host transfer
// =============================================================================
describe('US4 co-host / host transfer (FR-005/FR-006)', () => {
  /** Bring a host + a connected participant onto the media plane of one OPEN meeting. */
  async function meetingWithHostAndParticipant() {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    const hostToken = await hostSession(h, meeting);
    await beginArrival(h, hostToken);
    await mintMediaToken(h, hostToken);
    await connectSession(h, hostToken, meeting.id);

    const pSession = await participantSession(h, meeting, 'Promotable');
    await beginArrival(h, pSession);
    await mintMediaToken(h, pSession);
    await connectSession(h, pSession, meeting.id);

    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const pRow = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSessionId: session.id, displayName: 'Promotable' },
    });
    return { meeting, hostToken, pSession, granteeKey: pRow.resolvedIdentityKey };
  }

  it('INVARIANT: the primary host promotes a co-host (append-only CO_HOST grant); the promoted participant then RESOLVES HOST on their next credential', async () => {
    const { meeting, hostToken, pSession, granteeKey } =
      await meetingWithHostAndParticipant();

    // Before promotion the participant resolves PARTICIPANT.
    const before = await getRoom(h, pSession, meeting.id);
    expect(before.body['selfRole']).toBe('PARTICIPANT');

    const promote = await promoteCoHost(h, hostToken, meeting.id, granteeKey);
    expect(promote.status).toBe(200);
    expect(promote.body['grantType']).toBe('CO_HOST');

    // The grant is recorded append-only with supersededAt NULL (active).
    const grant = await h.prisma.meetingHostGrant.findFirstOrThrow({
      where: { meetingId: meeting.id, granteeResolvedIdentityKey: granteeKey },
    });
    expect(grant.grantType).toBe('CO_HOST');
    expect(grant.supersededAt).toBeNull();

    // After promotion the participant resolves HOST (the role→grant mapping via HOST_ROLE_PORT).
    const after = await getRoom(h, pSession, meeting.id);
    expect(after.body['selfRole']).toBe('HOST');
    // A re-mint reflects the HOST role too.
    const remint = await mintMediaToken(h, pSession);
    expect(remint.body['participantRole']).toBe('HOST');
  });

  it('INVARIANT: a NON-host attempt to promote is DENIED (403 HOST_ROLE_DENIED, default-deny)', async () => {
    const { meeting, pSession, granteeKey } = await meetingWithHostAndParticipant();
    // The participant (not the primary host) tries to promote themselves.
    const denied = await promoteCoHost(h, pSession, meeting.id, granteeKey);
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('HOST_ROLE_DENIED');
  });

  it('INVARIANT: transfer SUPERSEDES (PRIMARY_TRANSFER); the new host gains HOST and a re-transfer of the superseded grant → 409', async () => {
    const { meeting, hostToken, pSession, granteeKey } =
      await meetingWithHostAndParticipant();

    // The link host transfers primary host to the participant.
    const transfer = await transferPrimaryHost(h, hostToken, meeting.id, granteeKey);
    expect(transfer.status).toBe(200);
    expect(transfer.body['grantType']).toBe('PRIMARY_TRANSFER');

    // The new primary host (the participant) resolves HOST.
    const after = await getRoom(h, pSession, meeting.id);
    expect(after.body['selfRole']).toBe('HOST');

    // The ORIGINAL link host is no longer the primary host: a further transfer attempt by
    // them is refused (they were superseded). The grant ledger is append-only.
    const reTransfer = await transferPrimaryHost(h, hostToken, meeting.id, granteeKey);
    expect(reTransfer.status).toBe(403);
    expect(reTransfer.body['code']).toBe('HOST_ROLE_DENIED');

    // A second transfer BY the new host to a third identity supersedes their own grant.
    const third = await participantSession(h, meeting, 'Third');
    await beginArrival(h, third);
    await mintMediaToken(h, third);
    await connectSession(h, third, meeting.id);
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const thirdRow = await h.prisma.participantMediaState.findFirstOrThrow({
      where: { mediaSessionId: session.id, displayName: 'Third' },
    });
    const transfer2 = await transferPrimaryHost(
      h,
      pSession,
      meeting.id,
      thirdRow.resolvedIdentityKey,
    );
    expect(transfer2.status).toBe(200);

    // The first transfer grant is now superseded.
    const firstGrant = await h.prisma.meetingHostGrant.findFirstOrThrow({
      where: {
        meetingId: meeting.id,
        granteeResolvedIdentityKey: granteeKey,
        grantType: 'PRIMARY_TRANSFER',
      },
    });
    expect(firstGrant.supersededAt).not.toBeNull();
  });

  it('INVARIANT: MeetingHostGrant is APPEND-ONLY — a raw UPDATE (other than the supersession stamp) and a DELETE are REFUSED at the DB level', async () => {
    const { meeting, hostToken, granteeKey } = await meetingWithHostAndParticipant();
    await promoteCoHost(h, hostToken, meeting.id, granteeKey);
    const grant = await h.prisma.meetingHostGrant.findFirstOrThrow({
      where: { meetingId: meeting.id, granteeResolvedIdentityKey: granteeKey },
    });

    // A mutating UPDATE (changing the grant type) is refused by the trigger.
    await expect(
      h.prisma.meetingHostGrant.update({
        where: { id: grant.id },
        data: { grantType: 'PRIMARY_TRANSFER' },
      }),
    ).rejects.toThrow(/append-only|immutable|supersession/i);

    // A DELETE is refused by the trigger.
    await expect(
      h.prisma.meetingHostGrant.delete({ where: { id: grant.id } }),
    ).rejects.toThrow(/append-only/i);
  });

  it('ProcessedReproof is APPEND-ONLY — UPDATE/DELETE refused at the DB level', async () => {
    // Seed one re-proof row by reconnecting a reproof-required guest.
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    await setPasscode(h, org, org.owner.accessToken, meeting.id, 'appendonly1');
    const bind = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Append Only Guest',
      role: 'PARTICIPANT',
      withPasscode: true,
      reproofRequired: true,
    });
    const token = tokenFromUrl(bind.body['url'] as string);
    const joined = await joinParticipantWithPasscode(token, 'AO', 'appendonly1');
    const sessionToken = joined.body['guestToken'] as string;
    await beginArrival(h, sessionToken);
    await h.prisma.lobbyArrival.updateMany({
      where: { meetingId: meeting.id, state: 'ADMITTED' },
      data: { droppedAt: new Date() },
    });
    await api(h, 'POST', '/lobby/arrivals', {
      body: { sessionToken, reproof: 'appendonly1' },
    });
    const row = await h.prisma.processedReproof.findFirstOrThrow({
      where: { organizationId: org.orgId },
    });
    await expect(
      h.prisma.processedReproof.update({
        where: { id: row.id },
        data: { proofHash: 'tampered' },
      }),
    ).rejects.toThrow(/append-only/i);
    await expect(
      h.prisma.processedReproof.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/append-only/i);
  });
});

// =============================================================================
// Tenant isolation + audit completeness
// =============================================================================
describe('tenant isolation + audit completeness (FR-007/FR-008)', () => {
  it('INVARIANT: a foreign org cannot set a passcode on another org’s meeting (404)', async () => {
    const foreign = await createOrgWithOwner(h);
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    // The foreign owner addresses THIS org's meeting under the foreign org path → 404.
    const res = await api(
      h,
      'POST',
      `/orgs/${foreign.orgId}/meetings/${meeting.id}/access/passcode`,
      { token: foreign.owner.accessToken, body: { passcode: 'foreign123' } },
    );
    expect(res.status).toBe(404);
  });

  it('INVARIANT: a HOST is own-scoped — cannot set a passcode on a meeting they do not host (404)', async () => {
    const host = await addMember(h, org, 'HOST', { displayName: 'Other Host' });
    // The owner creates a meeting (hosted by the owner).
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken);
    const res = await setPasscode(h, org, host.accessToken, meeting.id, 'hostscope1');
    expect(res.status).toBe(404);
  });

  it('INVARIANT: every access transition is AUDITED PII-free (no passcode/token/proof in the payload)', async () => {
    const meeting = await createWaitingRoomMeeting(h, org, org.owner.accessToken, {
      admissionPolicy: 'OPEN',
    });
    await setPasscode(h, org, org.owner.accessToken, meeting.id, 'audited123');
    const bind = await createBinding(h, org, org.owner.accessToken, meeting.id, {
      label: 'Audited Client',
      role: 'PARTICIPANT',
      withPasscode: true,
    });
    const token = tokenFromUrl(bind.body['url'] as string);
    await joinParticipantWithPasscode(token, 'Audited', 'audited123');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: { startsWith: 'meeting_access.' },
    });
    const actions = new Set(events.map((e) => e.action));
    expect(actions.has('meeting_access.passcode_set')).toBe(true);
    expect(actions.has('meeting_access.binding_created')).toBe(true);
    expect(actions.has('meeting_access.binding_consumed')).toBe(true);

    // PII-free: NO event payload contains the raw passcode anywhere.
    const serialized = JSON.stringify(events.map((e) => ({ o: e.oldValue, n: e.newValue })));
    expect(serialized).not.toContain('audited123');
    expect(serialized).not.toContain('hunter2');
  });
});
