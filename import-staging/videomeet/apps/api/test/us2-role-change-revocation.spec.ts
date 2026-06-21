/**
 * T053 — US2-AS6: role change effective on the target's very next request
 * with the SAME access token; LAST_OWNER protection (FR-009); self-targeting
 * guards; concurrent changes both audited; revocation terminates sessions
 * in-transaction (FR-011); self-exit honors LAST_OWNER.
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

describe('US2 — role change & revocation (T053)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a role change is effective on the very next request with the SAME token (US2-AS6, FR-016)', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');

    // PARTICIPANT cannot read the member directory.
    const before = await api(h, 'GET', `/orgs/${org.orgId}/members`, {
      token: member.accessToken,
    });
    expect(before.status).toBe(403);

    const change = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${member.membershipId}/role`,
      { token: org.owner.accessToken, body: { role: 'ASSISTANT' } },
    );
    expect(change.status).toBe(200);
    expect(
      (change.body['membership'] as Record<string, unknown>)['role'],
    ).toBe('ASSISTANT');

    // SAME access token, no re-login — the new role applies immediately.
    const after = await api(h, 'GET', `/orgs/${org.orgId}/members`, {
      token: member.accessToken,
    });
    expect(after.status).toBe(200);

    // Audited with actor, target, old and new role.
    const events = await findAuditEvents(h, {
      action: 'membership.role_changed',
      targetId: member.membershipId,
    });
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.actorAccountId).toBe(org.owner.accountId);
    expect((events[0]?.oldValue as Record<string, unknown>)['role']).toBe(
      'PARTICIPANT',
    );
    expect((events[0]?.newValue as Record<string, unknown>)['role']).toBe(
      'ASSISTANT',
    );
  });

  it('demoting or revoking the sole Owner is refused — 409 LAST_OWNER (FR-009)', async () => {
    const demote = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${org.owner.membershipId}/role`,
      { token: org.owner.accessToken, body: { role: 'ADMIN' } },
    );
    expect(demote.status).toBe(409);
    expect(demote.body['code']).toBe('LAST_OWNER');

    const revoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/members/${org.owner.membershipId}`,
      { token: org.owner.accessToken },
    );
    expect(revoke.status).toBe(409);
    expect(revoke.body['code']).toBe('LAST_OWNER');

    const leave = await api(h, 'POST', `/orgs/${org.orgId}/members/me/leave`, {
      token: org.owner.accessToken,
    });
    expect(leave.status).toBe(409);
    expect(leave.body['code']).toBe('LAST_OWNER');

    // With a second Owner present, stepping down works (ownership transfer).
    const secondOwner = await seedMemberWithSession(h, org.orgId, 'OWNER', {
      mfaEnabled: true,
    });
    const demoteNow = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${secondOwner.membershipId}/role`,
      { token: org.owner.accessToken, body: { role: 'ADMIN' } },
    );
    expect(demoteNow.status).toBe(200);
  });

  it('self-escalation is denied and audited (spec self-targeting edge case)', async () => {
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });
    // An Admin granting THEMSELVES Owner — privileged change, Owner-only.
    const escalate = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${admin.membershipId}/role`,
      { token: admin.accessToken, body: { role: 'OWNER' } },
    );
    expect(escalate.status).toBe(403);
    expect(escalate.body['code']).toBe('PERMISSION_DENIED');

    const denials = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: admin.accountId,
    });
    expect(denials.length).toBeGreaterThan(0);
  });

  it('Admin touching an Owner/Admin member is denied (Owner-only privileged paths)', async () => {
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });
    const otherAdmin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });

    const change = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${otherAdmin.membershipId}/role`,
      { token: admin.accessToken, body: { role: 'HOST' } },
    );
    expect(change.status).toBe(403);

    const revoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/members/${otherAdmin.membershipId}`,
      { token: admin.accessToken },
    );
    expect(revoke.status).toBe(403);
  });

  it('concurrent role changes: last write wins, BOTH changes audited (spec edge case)', async () => {
    const target = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });

    const [first, second] = await Promise.all([
      api(h, 'PATCH', `/orgs/${org.orgId}/members/${target.membershipId}/role`, {
        token: org.owner.accessToken,
        body: { role: 'HOST' },
      }),
      api(h, 'PATCH', `/orgs/${org.orgId}/members/${target.membershipId}/role`, {
        token: admin.accessToken,
        body: { role: 'ASSISTANT' },
      }),
    ]);
    expect(first?.status).toBe(200);
    expect(second?.status).toBe(200);

    // The outcome is ONE of the two requested roles — never a merged state.
    const row = await h.prisma.membership.findUniqueOrThrow({
      where: { id: target.membershipId },
    });
    expect(['HOST', 'ASSISTANT']).toContain(row.role);

    // BOTH changes appear in the history with their actors.
    const events = await findAuditEvents(h, {
      action: 'membership.role_changed',
      targetId: target.membershipId,
    });
    expect(events.length).toBe(2);
    const actors = events.map((e) => e.actorAccountId);
    expect(actors).toContain(org.owner.accountId);
    expect(actors).toContain(admin.accountId);
  });

  it('revocation returns 204, terminates the target sessions in-transaction; next request is 401 (FR-011)', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'HOST');

    // The member is currently able to call the API.
    expect(
      (await api(h, 'GET', '/me', { token: member.accessToken })).status,
    ).toBe(200);

    const revoke = await api(
      h,
      'DELETE',
      `/orgs/${org.orgId}/members/${member.membershipId}`,
      { token: org.owner.accessToken },
    );
    expect(revoke.status).toBe(204);

    // Active session terminated, not honored until expiry.
    const next = await api(h, 'GET', '/me', { token: member.accessToken });
    expect(next.status).toBe(401);

    const session = await h.prisma.session.findUniqueOrThrow({
      where: { id: member.sessionId },
    });
    expect(session.revokedAt).not.toBeNull();
    expect(session.revokedReason).toBe('membership_revoked');

    const events = await findAuditEvents(h, {
      action: 'membership.revoked',
      targetId: member.membershipId,
    });
    expect(events).toHaveLength(1);
    expect((events[0]?.oldValue as Record<string, unknown>)['role']).toBe(
      'HOST',
    );
  });

  it('a member can leave (membership.left) — but not as the sole Owner', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    const leave = await api(h, 'POST', `/orgs/${org.orgId}/members/me/leave`, {
      token: member.accessToken,
    });
    expect(leave.status).toBe(204);

    const row = await h.prisma.membership.findUniqueOrThrow({
      where: { id: member.membershipId },
    });
    expect(row.status).toBe('REVOKED');

    const events = await findAuditEvents(h, {
      action: 'membership.left',
      targetId: member.membershipId,
    });
    expect(events).toHaveLength(1);

    // Already-revoked member acting again → no membership → 403/404 paths.
    const again = await api(h, 'POST', `/orgs/${org.orgId}/members/me/leave`, {
      token: member.accessToken,
    });
    expect([403, 404]).toContain(again.status);
  });

  it('role change on a revoked membership → 409 NOT_IN_ORGANIZATION', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    await api(h, 'DELETE', `/orgs/${org.orgId}/members/${member.membershipId}`, {
      token: org.owner.accessToken,
    });
    const change = await api(
      h,
      'PATCH',
      `/orgs/${org.orgId}/members/${member.membershipId}/role`,
      { token: org.owner.accessToken, body: { role: 'HOST' } },
    );
    expect(change.status).toBe(409);
    expect(change.body['code']).toBe('NOT_IN_ORGANIZATION');
  });
});
