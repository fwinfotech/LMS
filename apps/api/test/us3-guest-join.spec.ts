/**
 * T062 — US3: guest identify/resume/refusal (FR-034..FR-039, research R3):
 * display-name-only identification, attribution record + audit, reconnect
 * dedupe, expired/revoked refusal with NO identity created, `kind:"guest"`
 * everywhere, name collisions stay distinct, Host own-scope, no
 * cross-meeting correlation key (C3).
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

async function issueAuthorization(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingRef: string,
  expiresInMs = 3_600_000,
): Promise<{ id: string; joinToken: string }> {
  const response = await api(
    h,
    'POST',
    `/orgs/${org.orgId}/guest-authorizations`,
    {
      token,
      body: {
        meetingRef,
        expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
      },
    },
  );
  if (response.status !== 201) {
    throw new Error(`authorization failed ${response.status}`);
  }
  return {
    id: (response.body['authorization'] as { id: string }).id,
    joinToken: response.body['joinToken'] as string,
  };
}

describe('US3 — guest joins without an account (T062)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('identification asks ONLY for a display name; extra fields are rejected (FR-039, US3-AS1)', async () => {
    const auth = await issueAuthorization(h, org, org.owner.accessToken, 'm1');

    // The contract has exactly joinToken + displayName; whitelist validation
    // refuses anything else — no email/phone/credential field EXISTS.
    const extra = await api(h, 'POST', '/guest/identify', {
      body: {
        joinToken: auth.joinToken,
        displayName: 'Asha',
        email: 'should-not-exist@guest.test',
      },
    });
    expect(extra.status).toBe(400);

    const ok = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Asha' },
    });
    expect(ok.status).toBe(201);

    // Data minimization at rest: only name + scope + timestamps.
    const guestId = (ok.body['guest'] as { id: string }).id;
    const row = await h.prisma.guestIdentity.findUniqueOrThrow({
      where: { id: guestId },
    });
    expect(Object.keys(row).sort()).toEqual(
      [
        'createdAt',
        'displayName',
        'erasedAt',
        'id',
        'joinAuthorizationId',
        'lastSeenAt',
        'meetingRef',
        'organizationId',
      ].sort(),
    );
  });

  it('creates an attributable identity record + guest.identified audit (US3-AS2)', async () => {
    const auth = await issueAuthorization(h, org, org.owner.accessToken, 'm2');
    const response = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Client A' },
    });
    expect(response.status).toBe(201);
    const guest = response.body['guest'] as Record<string, unknown>;
    expect(guest['kind']).toBe('guest');
    expect(guest['meetingRef']).toBe('m2');
    expect(guest['organizationId']).toBe(org.orgId);
    expect(response.body['guestToken']).toBeTypeOf('string');

    const row = await h.prisma.guestIdentity.findUniqueOrThrow({
      where: { id: guest['id'] as string },
    });
    expect(row.displayName).toBe('Client A');
    expect(row.joinAuthorizationId).toBe(auth.id);
    expect(row.createdAt).toBeInstanceOf(Date);

    const events = await findAuditEvents(h, {
      action: 'guest.identified',
      targetId: guest['id'] as string,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorType).toBe('GUEST');
    expect(events[0]?.actorGuestId).toBe(guest['id']);
  });

  it('resume within the window returns the SAME identity — no duplicates (US3-AS3, FR-036)', async () => {
    const auth = await issueAuthorization(h, org, org.owner.accessToken, 'm3');
    const identify = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Reconnector' },
    });
    const guestId = (identify.body['guest'] as { id: string }).id;
    const guestToken = identify.body['guestToken'] as string;

    const resume = await api(h, 'POST', '/guest/resume', {
      body: { guestToken },
    });
    expect(resume.status).toBe(200);
    expect((resume.body['guest'] as { id: string }).id).toBe(guestId);

    // Exactly one identity row exists for this authorization+name.
    const count = await h.prisma.guestIdentity.count({
      where: { joinAuthorizationId: auth.id },
    });
    expect(count).toBe(1);

    const events = await findAuditEvents(h, {
      action: 'guest.rejoined',
      targetId: guestId,
    });
    expect(events).toHaveLength(1);
  });

  it('expired/revoked authorizations are refused with NO identity created (US3-AS4, FR-037)', async () => {
    // Expired (DB-authoritative, not just JWT expiry).
    const expired = await issueAuthorization(
      h,
      org,
      org.owner.accessToken,
      'm4-expired',
    );
    await h.prisma.guestJoinAuthorization.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredTry = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: expired.joinToken, displayName: 'Late' },
    });
    expect(expiredTry.status).toBe(403);
    expect(expiredTry.body['code']).toBe('GUEST_AUTHORIZATION_EXPIRED');

    // Revoked (meeting cancelled).
    const revoked = await issueAuthorization(
      h,
      org,
      org.owner.accessToken,
      'm4-revoked',
    );
    const revoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/guest-authorizations/${revoked.id}`,
      { token: org.owner.accessToken },
    );
    expect(revoke.status).toBe(204);
    const revokedTry = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: revoked.joinToken, displayName: 'Cancelled' },
    });
    expect(revokedTry.status).toBe(403);
    expect(revokedTry.body['code']).toBe('GUEST_AUTHORIZATION_REVOKED');

    // NO identity rows were created; refusals were audited.
    const identities = await h.prisma.guestIdentity.count({
      where: { joinAuthorizationId: { in: [expired.id, revoked.id] } },
    });
    expect(identities).toBe(0);

    for (const authorizationId of [expired.id, revoked.id]) {
      const refused = await findAuditEvents(h, {
        action: 'guest.entry_refused',
        targetId: authorizationId,
      });
      expect(refused.length).toBeGreaterThan(0);
    }

    // Resume after revocation is refused too.
    const live = await issueAuthorization(h, org, org.owner.accessToken, 'm4b');
    const identified = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: live.joinToken, displayName: 'Soon Gone' },
    });
    await api(h, 'DELETE', `/orgs/${org.orgId}/guest-authorizations/${live.id}`, {
      token: org.owner.accessToken,
    });
    const resume = await api(h, 'POST', '/guest/resume', {
      body: { guestToken: identified.body['guestToken'] },
    });
    expect(resume.status).toBe(403);
    expect(resume.body['code']).toBe('GUEST_AUTHORIZATION_REVOKED');
  });

  it('guests carry kind:"guest" on every payload (US3-AS5, FR-038)', async () => {
    const auth = await issueAuthorization(h, org, org.owner.accessToken, 'm5');
    await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Visible Guest' },
    });

    const list = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/guest-identities?meetingRef=m5`,
      { token: org.owner.accessToken },
    );
    expect(list.status).toBe(200);
    const items = list.body['items'] as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item['kind']).toBe('guest');
  });

  it('display-name collisions stay distinct identities (spec edge case)', async () => {
    const auth = await issueAuthorization(h, org, org.owner.accessToken, 'm6');
    const first = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Asha' },
    });
    // Lost token → a NEW identify creates a DISTINCT identity.
    const second = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.joinToken, displayName: 'Asha' },
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((first.body['guest'] as { id: string }).id).not.toBe(
      (second.body['guest'] as { id: string }).id,
    );
  });

  it('no cross-meeting correlation key exists (C3)', async () => {
    const authA = await issueAuthorization(h, org, org.owner.accessToken, 'm7a');
    const authB = await issueAuthorization(h, org, org.owner.accessToken, 'm7b');
    const inA = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: authA.joinToken, displayName: 'Same Person' },
    });
    const inB = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: authB.joinToken, displayName: 'Same Person' },
    });
    const guestA = inA.body['guest'] as Record<string, unknown>;
    const guestB = inB.body['guest'] as Record<string, unknown>;
    // Different meetings ⇒ disjoint identities; the payloads share no key
    // beyond org/meeting scope — ids differ, no stable person identifier.
    expect(guestA['id']).not.toBe(guestB['id']);
    expect(Object.keys(guestA).sort()).toEqual(
      ['displayName', 'id', 'kind', 'meetingRef', 'organizationId'].sort(),
    );
  });

  it('a guest token from meeting A cannot resume into meeting B (token bound to identity)', async () => {
    const authA = await issueAuthorization(h, org, org.owner.accessToken, 'm8a');
    const identified = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: authA.joinToken, displayName: 'Bound' },
    });
    const resume = await api(h, 'POST', '/guest/resume', {
      body: { guestToken: identified.body['guestToken'] },
    });
    // Resolves to the SAME identity in the SAME meeting — never another.
    expect((resume.body['guest'] as { meetingRef: string }).meetingRef).toBe(
      'm8a',
    );
  });

  it('Host sees only own-meeting guests; Admin/Owner/Auditor see org-wide (FR-015)', async () => {
    const host = await seedMemberWithSession(h, org.orgId, 'HOST');
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');

    // Host issues an authorization for THEIR meeting; the owner for another.
    const hostAuth = await issueAuthorization(h, org, host.accessToken, 'host-own');
    const ownerAuth = await issueAuthorization(
      h,
      org,
      org.owner.accessToken,
      'owner-meeting',
    );
    await api(h, 'POST', '/guest/identify', {
      body: { joinToken: hostAuth.joinToken, displayName: 'Host Guest' },
    });
    await api(h, 'POST', '/guest/identify', {
      body: { joinToken: ownerAuth.joinToken, displayName: 'Owner Guest' },
    });

    const hostView = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/guest-identities?limit=100`,
      { token: host.accessToken },
    );
    const hostRefs = (hostView.body['items'] as { meetingRef: string }[]).map(
      (g) => g.meetingRef,
    );
    expect(hostRefs).toContain('host-own');
    expect(hostRefs).not.toContain('owner-meeting');

    // Host cannot revoke another host's authorization (own scope → 404).
    const foreignRevoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/guest-authorizations/${ownerAuth.id}`,
      { token: host.accessToken },
    );
    expect(foreignRevoke.status).toBe(404);

    const auditorView = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/guest-identities?limit=100`,
      { token: auditor.accessToken },
    );
    const auditorRefs = (
      auditorView.body['items'] as { meetingRef: string }[]
    ).map((g) => g.meetingRef);
    expect(auditorRefs).toContain('host-own');
    expect(auditorRefs).toContain('owner-meeting');
  });
});
