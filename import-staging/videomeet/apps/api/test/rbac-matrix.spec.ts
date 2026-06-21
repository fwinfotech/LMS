/**
 * T050 — EXHAUSTIVE RBAC matrix suite (CRITICAL PATH, SC-003): for every
 * FR-017 role×capability cell reachable over HTTP in feature 001, allowed
 * cells succeed (2xx) and denied cells return 403 PERMISSION_DENIED AND
 * write an `access.denied` audit event (US2-AS1/AS4/AS5).
 *
 * `billing:manage` has no 001 endpoint (feature 015 owns it); its matrix
 * encoding is proven by the shared rbac test (T013).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORG_ROLES, ROLE_PERMISSIONS, type OrgRole, type Permission } from '@repo/shared';
import {
  api,
  createHarness,
  createOrgWithOwner,
  seedMemberWithSession,
  uniqueEmail,
  type ApiResponse,
  type Harness,
  type SeededMember,
  type TestOrg,
} from './helpers.js';

interface Probe {
  permission: Permission;
  run(actor: SeededMember): Promise<ApiResponse>;
}

describe('RBAC matrix (T050, SC-003)', () => {
  let h: Harness;
  let org: TestOrg;
  const actors = new Map<OrgRole, SeededMember>();

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    for (const role of ORG_ROLES) {
      actors.set(
        role,
        await seedMemberWithSession(h, org.orgId, role, {
          // Privileged actors are MFA-seeded (recorded decision 11); the
          // blocked-until-enrolled path is proven separately (T030/T069).
          mfaEnabled: role === 'OWNER' || role === 'ADMIN',
        }),
      );
    }
  });

  afterAll(async () => {
    await h.close();
  });

  /** Fresh non-privileged target member for mutating probes. */
  async function freshTarget(
    role: OrgRole = 'PARTICIPANT',
    mfaEnabled = false,
  ): Promise<SeededMember> {
    return seedMemberWithSession(h, org.orgId, role, { mfaEnabled });
  }

  async function freshInvitationId(): Promise<string> {
    const owner = actors.get('OWNER') as SeededMember;
    const response = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: owner.accessToken,
      body: { email: uniqueEmail('probe-invite'), role: 'PARTICIPANT' },
    });
    return (response.body['invitation'] as { id: string }).id;
  }

  async function freshAuthorizationId(token: string): Promise<string> {
    const response = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/guest-authorizations`,
      {
        token,
        body: {
          meetingRef: `probe-${Date.now()}-${Math.random()}`,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      },
    );
    return (response.body['authorization'] as { id: string }).id;
  }

  const probes: Probe[] = [
    {
      permission: 'org:settings:read',
      run: (actor) =>
        api(h, 'GET', `/orgs/${org.orgId}`, { token: actor.accessToken }),
    },
    {
      permission: 'org:settings:update',
      run: (actor) =>
        api(h, 'PATCH', `/orgs/${org.orgId}`, {
          token: actor.accessToken,
          body: { name: `Matrix Org ${Date.now()}` },
        }),
    },
    {
      permission: 'org:domains:manage',
      run: async (actor) => {
        const domain = `probe-${Date.now()}-${Math.floor(Math.random() * 1e6)}.test`;
        const response = await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
          token: actor.accessToken,
          body: { domain },
        });
        // Keep the org unrestricted for the other probes.
        await h.prisma.organizationDomain.deleteMany({
          where: { organizationId: org.orgId, domain },
        });
        return response;
      },
    },
    {
      permission: 'member:read',
      run: (actor) =>
        api(h, 'GET', `/orgs/${org.orgId}/members`, {
          token: actor.accessToken,
        }),
    },
    {
      permission: 'member:role:update',
      run: async (actor) => {
        const target = await freshTarget('PARTICIPANT');
        return api(
          h,
          'PATCH',
          `/orgs/${org.orgId}/members/${target.membershipId}/role`,
          { token: actor.accessToken, body: { role: 'ASSISTANT' } },
        );
      },
    },
    {
      permission: 'member:role:update:privileged',
      run: async (actor) => {
        const target = await freshTarget('PARTICIPANT');
        return api(
          h,
          'PATCH',
          `/orgs/${org.orgId}/members/${target.membershipId}/role`,
          { token: actor.accessToken, body: { role: 'ADMIN' } },
        );
      },
    },
    {
      permission: 'member:revoke',
      run: async (actor) => {
        const target = await freshTarget('PARTICIPANT');
        return api(
          h,
          'DELETE',
          `/orgs/${org.orgId}/members/${target.membershipId}`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'member:revoke:privileged',
      run: async (actor) => {
        const target = await freshTarget('ADMIN', true);
        return api(
          h,
          'DELETE',
          `/orgs/${org.orgId}/members/${target.membershipId}`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'member:mfa:reset',
      run: async (actor) => {
        const target = await freshTarget('PARTICIPANT', true);
        return api(
          h,
          'POST',
          `/orgs/${org.orgId}/members/${target.membershipId}/mfa-reset`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'member:password:force-reset',
      run: async (actor) => {
        const target = await freshTarget('PARTICIPANT');
        return api(
          h,
          'POST',
          `/orgs/${org.orgId}/members/${target.membershipId}/password-reset`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'invitation:create',
      run: (actor) =>
        api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
          token: actor.accessToken,
          body: { email: uniqueEmail('matrix-host'), role: 'HOST' },
        }),
    },
    {
      permission: 'invitation:create:privileged',
      run: (actor) =>
        api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
          token: actor.accessToken,
          body: { email: uniqueEmail('matrix-admin'), role: 'ADMIN' },
        }),
    },
    {
      permission: 'invitation:read',
      run: (actor) =>
        api(h, 'GET', `/orgs/${org.orgId}/invitations`, {
          token: actor.accessToken,
        }),
    },
    {
      permission: 'invitation:revoke',
      run: async (actor) => {
        const invitationId = await freshInvitationId();
        return api(
          h,
          'DELETE',
          `/orgs/${org.orgId}/invitations/${invitationId}`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'guest_authorization:create',
      run: (actor) =>
        api(h, 'POST', `/orgs/${org.orgId}/guest-authorizations`, {
          token: actor.accessToken,
          body: {
            meetingRef: `matrix-${actor.role}-${Date.now()}`,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        }),
    },
    {
      permission: 'guest_authorization:revoke',
      run: async (actor) => {
        // Holders revoke an authorization THEY created (HOST own-scope);
        // non-holders attempt one created by the owner.
        const canCreate =
          ROLE_PERMISSIONS[actor.role].has('guest_authorization:create');
        const creatorToken = canCreate
          ? actor.accessToken
          : (actors.get('OWNER') as SeededMember).accessToken;
        const id = await freshAuthorizationId(creatorToken);
        return api(
          h,
          'DELETE',
          `/orgs/${org.orgId}/guest-authorizations/${id}`,
          { token: actor.accessToken },
        );
      },
    },
    {
      permission: 'guest_identity:read',
      run: (actor) =>
        api(h, 'GET', `/orgs/${org.orgId}/guest-identities`, {
          token: actor.accessToken,
        }),
    },
    {
      permission: 'audit:read',
      run: (actor) =>
        api(h, 'GET', `/orgs/${org.orgId}/audit/identity-events`, {
          token: actor.accessToken,
        }),
    },
  ];

  it('enforces every reachable FR-017 cell: allowed → 2xx, denied → 403 + access.denied audit', async () => {
    const failures: string[] = [];

    for (const probe of probes) {
      for (const role of ORG_ROLES) {
        const actor = actors.get(role) as SeededMember;
        const allowed = ROLE_PERMISSIONS[role].has(probe.permission);

        const denialsBefore = await h.prisma.auditEvent.count({
          where: { action: 'access.denied', actorAccountId: actor.accountId },
        });
        const response = await probe.run(actor);

        if (allowed) {
          if (response.status < 200 || response.status >= 300) {
            failures.push(
              `${role} × ${probe.permission}: expected 2xx, got ${response.status} ${JSON.stringify(response.body)}`,
            );
          }
        } else {
          if (response.status !== 403) {
            failures.push(
              `${role} × ${probe.permission}: expected 403, got ${response.status} ${JSON.stringify(response.body)}`,
            );
            continue;
          }
          if (response.body['code'] !== 'PERMISSION_DENIED') {
            failures.push(
              `${role} × ${probe.permission}: expected PERMISSION_DENIED, got ${String(response.body['code'])}`,
            );
          }
          const denialsAfter = await h.prisma.auditEvent.count({
            where: {
              action: 'access.denied',
              actorAccountId: actor.accountId,
            },
          });
          if (denialsAfter <= denialsBefore) {
            failures.push(
              `${role} × ${probe.permission}: denial was NOT audited (US2-AS1)`,
            );
          }
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  }, 120_000);

  it('Admin sees org-wide configuration, members, invitations and events (US2-AS4)', async () => {
    const admin = actors.get('ADMIN') as SeededMember;
    for (const path of [
      `/orgs/${org.orgId}`,
      `/orgs/${org.orgId}/members`,
      `/orgs/${org.orgId}/invitations`,
      `/orgs/${org.orgId}/audit/identity-events`,
    ]) {
      const response = await api(h, 'GET', path, { token: admin.accessToken });
      expect(response.status, path).toBe(200);
    }
    // Org-wide: the member list includes every seeded role.
    const members = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/members?limit=100`,
      { token: admin.accessToken },
    );
    const roles = (members.body['items'] as { role: string }[]).map(
      (m) => m.role,
    );
    for (const role of ORG_ROLES) expect(roles).toContain(role);
  });

  it('access.denied audit events carry actor, attempted action, and timestamp (US2-AS1)', async () => {
    const participant = actors.get('PARTICIPANT') as SeededMember;
    await api(h, 'GET', `/orgs/${org.orgId}/members`, {
      token: participant.accessToken,
    });
    const denial = await h.prisma.auditEvent.findFirst({
      where: {
        action: 'access.denied',
        actorAccountId: participant.accountId,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(denial).not.toBeNull();
    expect(denial?.organizationId).toBe(org.orgId);
    expect(
      (denial?.newValue as Record<string, unknown>)['attempted'],
    ).toBeTypeOf('string');
    expect(denial?.createdAt).toBeInstanceOf(Date);
    expect(denial?.correlationId).toBeTypeOf('string');
  });
});
