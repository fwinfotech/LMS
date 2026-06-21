/**
 * T051 — Auditor write-attempt suite (SC-010 write half, FR-014, US2-AS2):
 * every state-changing 001 route invoked as AUDITOR → 403 + audit + ZERO
 * state changes (verified by re-reading); the /me/** self-service carve-out
 * still works for the Auditor.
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

describe('Auditor write attempts (T051)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;
  let target: SeededMember;
  let pendingInvitationId: string;
  let authorizationId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    target = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT', {
      mfaEnabled: true,
    });

    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: uniqueEmail('auditor-target'), role: 'HOST' },
    });
    pendingInvitationId = (invite.body['invitation'] as { id: string }).id;

    const auth = await api(h, 'POST', `/orgs/${org.orgId}/guest-authorizations`, {
      token: org.owner.accessToken,
      body: {
        meetingRef: 'auditor-probe-meeting',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    authorizationId = (auth.body['authorization'] as { id: string }).id;
  });

  afterAll(async () => {
    await h.close();
  });

  it('every state-changing org route is blocked with 403, audited, and changes nothing', async () => {
    const attempts: {
      name: string;
      method: 'POST' | 'PATCH' | 'DELETE';
      path: string;
      body?: unknown;
    }[] = [
      {
        name: 'org settings update',
        method: 'PATCH',
        path: `/orgs/${org.orgId}`,
        body: { name: 'Auditor Was Here' },
      },
      {
        name: 'domain add',
        method: 'POST',
        path: `/orgs/${org.orgId}/domains`,
        body: { domain: 'auditor.test' },
      },
      { name: 'domain remove', method: 'DELETE', path: `/orgs/${org.orgId}/domains/auditor.test` },
      {
        name: 'invitation create',
        method: 'POST',
        path: `/orgs/${org.orgId}/invitations`,
        body: { email: uniqueEmail('aud'), role: 'HOST' },
      },
      {
        name: 'invitation revoke',
        method: 'DELETE',
        path: `/orgs/${org.orgId}/invitations/${pendingInvitationId}`,
      },
      {
        name: 'role change',
        method: 'PATCH',
        path: `/orgs/${org.orgId}/members/${target.membershipId}/role`,
        body: { role: 'HOST' },
      },
      {
        name: 'membership revoke',
        method: 'DELETE',
        path: `/orgs/${org.orgId}/members/${target.membershipId}`,
      },
      {
        name: 'member MFA reset',
        method: 'POST',
        path: `/orgs/${org.orgId}/members/${target.membershipId}/mfa-reset`,
      },
      {
        name: 'forced password reset',
        method: 'POST',
        path: `/orgs/${org.orgId}/members/${target.membershipId}/password-reset`,
      },
      {
        name: 'guest authorization create',
        method: 'POST',
        path: `/orgs/${org.orgId}/guest-authorizations`,
        body: { meetingRef: 'aud-m', expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
      },
      {
        name: 'guest authorization revoke',
        method: 'DELETE',
        path: `/orgs/${org.orgId}/guest-authorizations/${authorizationId}`,
      },
    ];

    for (const attempt of attempts) {
      const before = await h.prisma.auditEvent.count({
        where: { action: 'access.denied', actorAccountId: auditor.accountId },
      });
      const response = await api(h, attempt.method, attempt.path, {
        token: auditor.accessToken,
        ...(attempt.body !== undefined ? { body: attempt.body } : {}),
      });
      expect(response.status, attempt.name).toBe(403);
      expect(response.body['code'], attempt.name).toBe('PERMISSION_DENIED');
      const after = await h.prisma.auditEvent.count({
        where: { action: 'access.denied', actorAccountId: auditor.accountId },
      });
      expect(after, `${attempt.name} must be audited`).toBeGreaterThan(before);
    }

    // ZERO state changes (verified by re-reading).
    const orgRow = await h.prisma.organization.findUniqueOrThrow({
      where: { id: org.orgId },
    });
    expect(orgRow.name).not.toBe('Auditor Was Here');

    const domains = await h.prisma.organizationDomain.count({
      where: { organizationId: org.orgId },
    });
    expect(domains).toBe(0);

    const invitation = await h.prisma.vmInvitation.findUniqueOrThrow({
      where: { id: pendingInvitationId },
    });
    expect(invitation.status).toBe('PENDING');

    const membership = await h.prisma.membership.findUniqueOrThrow({
      where: { id: target.membershipId },
    });
    expect(membership.role).toBe('PARTICIPANT');
    expect(membership.status).toBe('ACTIVE');

    const targetAccount = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: target.accountId },
    });
    expect(targetAccount.mfaState).toBe('ENABLED');

    const authorization = await h.prisma.guestJoinAuthorization.findUniqueOrThrow({
      where: { id: authorizationId },
    });
    expect(authorization.revokedAt).toBeNull();
  });

  it('the /me/** self-service carve-out still works for the Auditor (FR-014)', async () => {
    const me = await api(h, 'GET', '/me', { token: auditor.accessToken });
    expect(me.status).toBe(200);
    expect((me.body['membership'] as Record<string, unknown>)['role']).toBe('AUDITOR');

    const profile = await api(h, 'PATCH', '/me', {
      token: auditor.accessToken,
      body: { displayName: 'Compliance Auditor' },
    });
    expect(profile.status).toBe(200);

    const sessions = await api(h, 'GET', '/me/sessions', {
      token: auditor.accessToken,
    });
    expect(sessions.status).toBe(200);

    // Auditors may enroll MFA voluntarily (FR-031).
    const enrollment = await api(h, 'POST', '/me/mfa/enrollment', {
      token: auditor.accessToken,
    });
    expect(enrollment.status).toBe(200);
    expect(enrollment.body['secret']).toBeTypeOf('string');
  });

  it('Auditor read surfaces stay available (org-wide read role)', async () => {
    for (const path of [
      `/orgs/${org.orgId}`,
      `/orgs/${org.orgId}/members`,
      `/orgs/${org.orgId}/invitations`,
      `/orgs/${org.orgId}/guest-identities`,
      `/orgs/${org.orgId}/audit/identity-events`,
    ]) {
      const response = await api(h, 'GET', path, {
        token: auditor.accessToken,
      });
      expect(response.status, path).toBe(200);
    }
  });
});
