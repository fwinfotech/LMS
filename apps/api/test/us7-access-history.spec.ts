/**
 * T097 — US7: the audit-ready membership lifecycle review surface.
 * Scripted invite lifecycle → events with correct fields; role-change and
 * revocation entries; structural Auditor read-onlyness (no write routes
 * exist); cross-org invisibility; targetAccountId per-member history
 * (SC-010 read half); guest/erased actor rendering; FR-043 payload scan.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  seedMemberWithSession,
  uniqueEmail,
  type Harness,
  type SeededMember,
  type TestOrg,
} from './helpers.js';

describe('US7 — identity/access event history (T097)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;
  let memberAccountId: string;
  let memberEmail: string;
  let membershipId: string;
  let memberToken: string;
  let invitationId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');

    // Scripted lifecycle: invite → accept → role change ×2 → revoke.
    memberEmail = uniqueEmail('lifecycle');
    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: memberEmail, role: 'PARTICIPANT' },
    });
    invitationId = (invite.body['invitation'] as { id: string }).id;

    const member = await createAccount(h, { email: memberEmail });
    memberAccountId = member.accountId;
    memberToken = member.accessToken;
    const token = h.mailbox.lastTo(memberEmail, 'invitation')?.data['token'] as string;
    const accept = await api(h, 'POST', `/invitations/${token}/accept`, {
      token: member.accessToken,
      body: {},
    });
    membershipId = (accept.body['membership'] as { id: string }).id;

    await api(h, 'PATCH', `/orgs/${org.orgId}/members/${membershipId}/role`, {
      token: org.owner.accessToken,
      body: { role: 'HOST' },
    });
    await api(h, 'PATCH', `/orgs/${org.orgId}/members/${membershipId}/role`, {
      token: org.owner.accessToken,
      body: { role: 'ASSISTANT' },
    });
    await api(h, 'DELETE', `/orgs/${org.orgId}/members/${membershipId}`, {
      token: org.owner.accessToken,
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it('invitation lifecycle events show inviter, invitee email, role, and status changes (US7-AS1)', async () => {
    const response = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?targetType=Invitation&targetId=${invitationId}`,
      { token: auditor.accessToken },
    );
    expect(response.status).toBe(200);
    const items = response.body['items'] as Record<string, unknown>[];
    const actions = items.map((e) => e['action']);
    expect(actions).toContain('invitation.created');
    expect(actions).toContain('invitation.accepted');

    const created = items.find((e) => e['action'] === 'invitation.created');
    expect(
      (created?.['actor'] as Record<string, unknown>)['accountId'],
    ).toBe(org.owner.accountId);
    const createdValue = created?.['newValue'] as Record<string, unknown>;
    expect(createdValue['email']).toBe(memberEmail);
    expect(createdValue['role']).toBe('PARTICIPANT');
    expect(createdValue['status']).toBe('PENDING');
    expect(createdValue['expiresAt']).toBeTypeOf('string');
    expect(created?.['createdAt']).toBeTypeOf('string');

    const accepted = items.find((e) => e['action'] === 'invitation.accepted');
    expect(
      (accepted?.['oldValue'] as Record<string, unknown>)['status'],
    ).toBe('PENDING');
    expect(
      (accepted?.['newValue'] as Record<string, unknown>)['status'],
    ).toBe('ACCEPTED');
  });

  it('role-change entries carry actor, target member, old role, new role, timestamp (US7-AS2)', async () => {
    const response = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?action=membership.role_changed&targetType=Membership&targetId=${membershipId}`,
      { token: auditor.accessToken },
    );
    const items = response.body['items'] as Record<string, unknown>[];
    expect(items.length).toBe(2); // both scripted changes (newest first)

    const latest = items[0] as Record<string, unknown>;
    expect((latest['actor'] as Record<string, unknown>)['accountId']).toBe(
      org.owner.accountId,
    );
    expect((latest['target'] as Record<string, unknown>)['id']).toBe(
      membershipId,
    );
    expect((latest['oldValue'] as Record<string, unknown>)['role']).toBe(
      'HOST',
    );
    expect((latest['newValue'] as Record<string, unknown>)['role']).toBe(
      'ASSISTANT',
    );
    expect(latest['createdAt']).toBeTypeOf('string');
  });

  it('revocation entries show actor/target/timestamp/role-held; the member lost access at once (US7-AS3)', async () => {
    const response = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?action=membership.revoked`,
      { token: auditor.accessToken },
    );
    const items = response.body['items'] as Record<string, unknown>[];
    const entry = items.find(
      (e) => (e['target'] as Record<string, unknown>)['id'] === membershipId,
    );
    expect(entry).toBeDefined();
    expect((entry?.['actor'] as Record<string, unknown>)['accountId']).toBe(
      org.owner.accountId,
    );
    expect((entry?.['oldValue'] as Record<string, unknown>)['role']).toBe(
      'ASSISTANT',
    );
    expect(entry?.['createdAt']).toBeTypeOf('string');

    // The revoked member's session was terminated (FR-011) — 401 now.
    expect((await api(h, 'GET', '/me', { token: memberToken })).status).toBe(
      401,
    );
  });

  it('NO write routes exist under /audit/** — read-onlyness is structural (US7-AS4)', async () => {
    for (const method of ['POST', 'PATCH', 'DELETE'] as const) {
      const collection = await api(
        h,
        method,
        `/orgs/${org.orgId}/audit/identity-events`,
        { token: org.owner.accessToken, body: {} },
      );
      expect(collection.status, `${method} collection`).toBe(404);

      const events = await api(
        h,
        'GET',
        `/orgs/${org.orgId}/audit/identity-events?limit=1`,
        { token: auditor.accessToken },
      );
      const firstId = (events.body['items'] as { id: string }[])[0]?.id;
      if (firstId !== undefined) {
        const item = await api(
          h,
          method,
          `/orgs/${org.orgId}/audit/identity-events/${firstId}`,
          { token: org.owner.accessToken, body: {} },
        );
        expect(item.status, `${method} item`).toBe(404);
      }
    }

    // Auditor GET succeeds; non-permitted roles → 403 + audited.
    expect(
      (
        await api(h, 'GET', `/orgs/${org.orgId}/audit/identity-events`, {
          token: auditor.accessToken,
        })
      ).status,
    ).toBe(200);

    const host = await seedMemberWithSession(h, org.orgId, 'HOST');
    const denied = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events`,
      { token: host.accessToken },
    );
    expect(denied.status).toBe(403);
    const denials = await h.prisma.auditEvent.count({
      where: { action: 'access.denied', actorAccountId: host.accountId },
    });
    expect(denials).toBeGreaterThan(0);
  });

  it("org B's events are unreachable from org A — incl. targetAccountId filters (US7-AS5)", async () => {
    const orgB = await createOrgWithOwner(h);
    const filtered = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/audit/identity-events?targetAccountId=${memberAccountId}`,
      { token: orgB.owner.accessToken },
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body['items']).toEqual([]);
  });

  it('targetAccountId returns one member’s full history newest-first (SC-010 read half)', async () => {
    const response = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?targetAccountId=${memberAccountId}&limit=100`,
      { token: auditor.accessToken },
    );
    expect(response.status).toBe(200);
    const items = response.body['items'] as Record<string, unknown>[];
    const actions = items.map((e) => e['action']);
    // The complete lifecycle: invite → accepted → role changes → revocation.
    expect(actions).toContain('invitation.created');
    expect(actions).toContain('invitation.accepted');
    expect(actions).toContain('membership.role_changed');
    expect(actions).toContain('membership.revoked');

    // Newest first.
    const timestamps = items.map((e) => Date.parse(e['createdAt'] as string));
    for (let i = 1; i < timestamps.length; i += 1) {
      expect(timestamps[i - 1]).toBeGreaterThanOrEqual(timestamps[i] as number);
    }
  });

  it('guest actors render with kind:"guest"; erased accounts as "Erased user" (US3-AS5, C7)', async () => {
    // Guest event.
    const auth = await api(h, 'POST', `/orgs/${org.orgId}/guest-authorizations`, {
      token: org.owner.accessToken,
      body: {
        meetingRef: 'history-meeting',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.body['joinToken'], displayName: 'History Guest' },
    });

    const guestEvents = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?action=guest.identified`,
      { token: auditor.accessToken },
    );
    const guestEntry = (guestEvents.body['items'] as Record<string, unknown>[])[0];
    const guestActor = guestEntry?.['actor'] as Record<string, unknown>;
    expect(guestActor['type']).toBe('GUEST');
    expect(guestActor['kind']).toBe('guest');
    expect(guestActor['displayName']).toBe('History Guest');

    // Erased member renders pseudonymously.
    const erasee = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: uniqueEmail('erase-me'), role: 'PARTICIPANT' },
    });
    const eraseeEmail = (erasee.body['invitation'] as { email: string }).email;
    const member = await createAccount(h, { email: eraseeEmail });
    const inviteToken = h.mailbox.lastTo(eraseeEmail, 'invitation')?.data['token'] as string;
    await api(h, 'POST', `/invitations/${inviteToken}/accept`, {
      token: member.accessToken,
      body: {},
    });
    const erase = await api(h, 'POST', '/me/erasure', {
      token: member.accessToken,
      body: { password: member.password },
    });
    expect(erase.status).toBe(202);

    const memberEvents = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?actorAccountId=${member.accountId}&limit=100`,
      { token: auditor.accessToken },
    );
    const entries = memberEvents.body['items'] as Record<string, unknown>[];
    expect(entries.length).toBeGreaterThan(0); // entries persist after erasure
    for (const entry of entries) {
      const actor = entry['actor'] as Record<string, unknown>;
      expect(actor['displayName']).toBe('Erased user'); // pseudonymous ref
      expect(actor['accountId']).toBe(member.accountId);
    }
  });

  it('FR-043 scan — no event payload contains credential/token/secret/session material (SC-007)', async () => {
    const response = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/identity-events?limit=100`,
      { token: auditor.accessToken },
    );
    const items = response.body['items'] as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(items).toLowerCase();
    for (const needle of [
      'passwordhash',
      'tokenhash',
      'refreshtoken',
      'mfasecret',
      'recoverycode',
      'codehash',
      'sessionid',
      '"secret"',
    ]) {
      expect(serialized, `payloads must not contain ${needle}`).not.toContain(
        needle,
      );
    }
  });
});
