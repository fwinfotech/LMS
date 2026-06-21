/**
 * T052 — Tenant isolation suite (CRITICAL PATH, SC-004, FR-010, US7-AS5):
 * two orgs seeded; every list/lookup/search surface returns 404/empty for
 * foreign resources — cross-tenant ids indistinguishable from nonexistent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
  uniqueEmail,
} from './helpers.js';

describe('Tenant isolation (T052, SC-004)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let memberB: SeededMember;
  let invitationBId: string;
  let invitationBEmail: string;
  let authorizationBId: string;
  let guestBId: string;
  let auditEventBId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    memberB = await seedMemberWithSession(h, orgB.orgId, 'PARTICIPANT', {
      mfaEnabled: true,
    });

    invitationBEmail = uniqueEmail('org-b-invitee');
    const invite = await api(h, 'POST', `/orgs/${orgB.orgId}/invitations`, {
      token: orgB.owner.accessToken,
      body: { email: invitationBEmail, role: 'HOST' },
    });
    invitationBId = (invite.body['invitation'] as { id: string }).id;

    const auth = await api(h, 'POST', `/orgs/${orgB.orgId}/guest-authorizations`, {
      token: orgB.owner.accessToken,
      body: {
        meetingRef: 'org-b-meeting',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    authorizationBId = (auth.body['authorization'] as { id: string }).id;

    const identify = await api(h, 'POST', '/guest/identify', {
      body: {
        joinToken: auth.body['joinToken'],
        displayName: 'Org B Guest',
      },
    });
    guestBId = (identify.body['guest'] as { id: string }).id;

    const eventB = await h.prisma.auditEvent.findFirstOrThrow({
      where: { organizationId: orgB.orgId },
    });
    auditEventBId = eventB.id;

    await h.prisma.organizationDomain.create({
      data: {
        organizationId: orgB.orgId,
        domain: 'org-b-only.test',
        createdByAccountId: orgB.owner.accountId,
      },
    });
  });

  afterAll(async () => {
    await h.close();
  });

  it("org B's org-scoped routes are 404 for org A members (route binding)", async () => {
    const paths: ['GET' | 'POST' | 'PATCH' | 'DELETE', string][] = [
      ['GET', `/orgs/${orgB.orgId}`],
      ['GET', `/orgs/${orgB.orgId}/members`],
      ['GET', `/orgs/${orgB.orgId}/invitations`],
      ['GET', `/orgs/${orgB.orgId}/domains`],
      ['GET', `/orgs/${orgB.orgId}/guest-identities`],
      ['GET', `/orgs/${orgB.orgId}/audit/identity-events`],
    ];
    for (const [method, path] of paths) {
      const response = await api(h, method, path, {
        token: orgA.owner.accessToken,
      });
      expect(response.status, path).toBe(404);
      expect(response.body['code'], path).toBe('NOT_FOUND');
    }
  });

  it("foreign ids addressed through the actor's OWN org are 404 (lookup isolation)", async () => {
    const attempts: {
      name: string;
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      path: string;
      body?: unknown;
    }[] = [
      {
        name: 'role change by foreign membership id',
        method: 'PATCH',
        path: `/orgs/${orgA.orgId}/members/${memberB.membershipId}/role`,
        body: { role: 'HOST' },
      },
      {
        name: 'revoke by foreign membership id',
        method: 'DELETE',
        path: `/orgs/${orgA.orgId}/members/${memberB.membershipId}`,
      },
      {
        name: 'MFA reset by foreign membership id',
        method: 'POST',
        path: `/orgs/${orgA.orgId}/members/${memberB.membershipId}/mfa-reset`,
      },
      {
        name: 'forced reset by foreign membership id',
        method: 'POST',
        path: `/orgs/${orgA.orgId}/members/${memberB.membershipId}/password-reset`,
      },
      {
        name: 'invitation revoke by foreign id',
        method: 'DELETE',
        path: `/orgs/${orgA.orgId}/invitations/${invitationBId}`,
      },
      {
        name: 'guest authorization revoke by foreign id',
        method: 'DELETE',
        path: `/orgs/${orgA.orgId}/guest-authorizations/${authorizationBId}`,
      },
      {
        name: 'audit event by foreign id',
        method: 'GET',
        path: `/orgs/${orgA.orgId}/audit/identity-events/${auditEventBId}`,
      },
    ];
    for (const attempt of attempts) {
      const response = await api(h, attempt.method, attempt.path, {
        token: orgA.owner.accessToken,
        ...(attempt.body !== undefined ? { body: attempt.body } : {}),
      });
      expect(response.status, attempt.name).toBe(404);
      expect(response.body['code'], attempt.name).toBe('NOT_FOUND');
    }

    // Nothing in org B changed.
    const membershipB = await h.prisma.membership.findUniqueOrThrow({
      where: { id: memberB.membershipId },
    });
    expect(membershipB.role).toBe('PARTICIPANT');
    expect(membershipB.status).toBe('ACTIVE');
    const invitationB = await h.prisma.vmInvitation.findUniqueOrThrow({
      where: { id: invitationBId },
    });
    expect(invitationB.status).toBe('PENDING');
  });

  it('search/list surfaces never leak foreign rows — incl. email filters (US7-AS5)', async () => {
    // Invitation email lookup scoped by construction.
    const byEmail = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/invitations?email=${encodeURIComponent(invitationBEmail)}`,
      { token: orgA.owner.accessToken },
    );
    expect(byEmail.status).toBe(200);
    expect(byEmail.body['items']).toEqual([]);

    // Member directory of A contains no B accounts.
    const members = await api(h, 'GET', `/orgs/${orgA.orgId}/members?limit=100`, {
      token: orgA.owner.accessToken,
    });
    const accountIds = (members.body['items'] as { accountId: string }[]).map((m) => m.accountId);
    expect(accountIds).not.toContain(memberB.accountId);
    expect(accountIds).not.toContain(orgB.owner.accountId);

    // Guest identities of A contain none of B's guests.
    const guests = await api(h, 'GET', `/orgs/${orgA.orgId}/guest-identities?limit=100`, {
      token: orgA.owner.accessToken,
    });
    const guestIds = (guests.body['items'] as { id: string }[]).map((g) => g.id);
    expect(guestIds).not.toContain(guestBId);

    // Audit events of A contain no org-B events.
    const events = await api(h, 'GET', `/orgs/${orgA.orgId}/audit/identity-events?limit=100`, {
      token: orgA.owner.accessToken,
    });
    const orgIds = new Set((events.body['items'] as { id: string }[]).map((e) => e.id));
    expect(orgIds.has(auditEventBId)).toBe(false);

    // targetAccountId convenience filter cannot cross tenants.
    const byTarget = await api(
      h,
      'GET',
      `/orgs/${orgA.orgId}/audit/identity-events?targetAccountId=${memberB.accountId}`,
      { token: orgA.owner.accessToken },
    );
    expect(byTarget.status).toBe(200);
    expect(byTarget.body['items']).toEqual([]);

    // Domain configuration is invisible across orgs.
    const domains = await api(h, 'GET', `/orgs/${orgA.orgId}/domains`, {
      token: orgA.owner.accessToken,
    });
    expect((domains.body['items'] as { domain: string }[]).map((d) => d.domain)).not.toContain(
      'org-b-only.test',
    );
  });

  it('foreign and nonexistent ids are indistinguishable (no existence probing)', async () => {
    const foreign = await api(h, 'DELETE', `/orgs/${orgA.orgId}/invitations/${invitationBId}`, {
      token: orgA.owner.accessToken,
    });
    const nonexistent = await api(
      h,
      'DELETE',
      `/orgs/${orgA.orgId}/invitations/00000000-0000-4000-8000-000000000000`,
      { token: orgA.owner.accessToken },
    );
    expect(foreign.status).toBe(nonexistent.status);
    expect(foreign.body['code']).toBe(nonexistent.body['code']);
    expect(foreign.body['message']).toBe(nonexistent.body['message']);
  });
});
