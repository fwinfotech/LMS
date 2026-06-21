/**
 * T069 — US4-AS1 (privileged actions blocked until enrollment — SC-006 gate
 * half) and US4-AS2 (provision → confirm → ENABLED with exactly 10 recovery
 * codes shown once); wrong code keeps PENDING; re-provision while ENABLED →
 * 409; voluntary enrollment for non-privileged roles (FR-031).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generateTotpCode } from '../src/mfa/totp.js';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  uniqueEmail,
} from './helpers.js';

describe('US4 — MFA enrollment & the privileged gate (T069)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('an un-enrolled Owner is blocked from EVERY privileged action — 403 MFA_ENROLLMENT_REQUIRED + audit (US4-AS1)', async () => {
    // Org creation itself is not privileged; everything Owner/Admin-only is.
    const owner = await createAccount(h, { displayName: 'Unenrolled Owner' });
    const orgResponse = await api(h, 'POST', '/orgs', {
      token: owner.accessToken,
      body: { name: 'Gate Test Org' },
    });
    expect(orgResponse.status).toBe(201);
    const orgId = (orgResponse.body['organization'] as { id: string }).id;
    const target = await seedMemberWithSession(h, orgId, 'PARTICIPANT', {
      mfaEnabled: true,
    });

    const privilegedAttempts: {
      name: string;
      method: 'POST' | 'PATCH' | 'DELETE';
      path: string;
      body?: unknown;
    }[] = [
      {
        name: 'invite',
        method: 'POST',
        path: `/orgs/${orgId}/invitations`,
        body: { email: uniqueEmail('gate'), role: 'HOST' },
      },
      {
        name: 'role change',
        method: 'PATCH',
        path: `/orgs/${orgId}/members/${target.membershipId}/role`,
        body: { role: 'HOST' },
      },
      {
        name: 'revoke member',
        method: 'DELETE',
        path: `/orgs/${orgId}/members/${target.membershipId}`,
      },
      { name: 'org settings', method: 'PATCH', path: `/orgs/${orgId}`, body: { name: 'New Name' } },
      {
        name: 'domain add',
        method: 'POST',
        path: `/orgs/${orgId}/domains`,
        body: { domain: 'gate.test' },
      },
      {
        name: 'MFA reset',
        method: 'POST',
        path: `/orgs/${orgId}/members/${target.membershipId}/mfa-reset`,
      },
      {
        name: 'forced password reset',
        method: 'POST',
        path: `/orgs/${orgId}/members/${target.membershipId}/password-reset`,
      },
    ];

    for (const attempt of privilegedAttempts) {
      const before = await h.prisma.auditEvent.count({
        where: { action: 'access.denied', actorAccountId: owner.accountId },
      });
      const response = await api(h, attempt.method, attempt.path, {
        token: owner.accessToken,
        ...(attempt.body !== undefined ? { body: attempt.body } : {}),
      });
      expect(response.status, attempt.name).toBe(403);
      expect(response.body['code'], attempt.name).toBe('MFA_ENROLLMENT_REQUIRED');
      const after = await h.prisma.auditEvent.count({
        where: { action: 'access.denied', actorAccountId: owner.accountId },
      });
      expect(after, `${attempt.name} audited`).toBeGreaterThan(before);
    }

    // Non-privileged reads still work for the un-enrolled Owner.
    expect(
      (
        await api(h, 'GET', `/orgs/${orgId}/members`, {
          token: owner.accessToken,
        })
      ).status,
    ).toBe(200);
  });

  it('provision → confirm enables MFA with exactly 10 hashed recovery codes shown once (US4-AS2)', async () => {
    const actor = await createAccount(h);

    const provision = await api(h, 'POST', '/me/mfa/enrollment', {
      token: actor.accessToken,
    });
    expect(provision.status).toBe(200);
    const secret = provision.body['secret'] as string;
    const otpauthUri = provision.body['otpauthUri'] as string;
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(otpauthUri).toContain('otpauth://totp/');
    expect(otpauthUri).toContain(encodeURIComponent(actor.email));

    // State is PENDING; the secret is encrypted at rest, never plaintext.
    const pending = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    expect(pending.mfaState).toBe('PENDING');
    expect(pending.mfaSecretEnc).not.toBeNull();
    expect(pending.mfaSecretEnc).not.toContain(secret);

    // Wrong code → 401; enrollment stays PENDING.
    const wrong = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
      token: actor.accessToken,
      body: { code: '000000' },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body['code']).toBe('INVALID_MFA_CODE');
    expect(
      (
        await h.prisma.vmAccount.findUniqueOrThrow({
          where: { id: actor.accountId },
        })
      ).mfaState,
    ).toBe('PENDING');

    // Valid code → ENABLED + exactly 10 recovery codes returned once.
    const confirm = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
      token: actor.accessToken,
      body: { code: generateTotpCode(secret) },
    });
    expect(confirm.status).toBe(200);
    const recoveryCodes = confirm.body['recoveryCodes'] as string[];
    expect(recoveryCodes).toHaveLength(10);
    for (const code of recoveryCodes) {
      expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    }

    const enabled = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: actor.accountId },
    });
    expect(enabled.mfaState).toBe('ENABLED');

    // Stored hashed — raw codes appear nowhere at rest (FR-030/FR-043).
    const rows = await h.prisma.mfaRecoveryCode.findMany({
      where: { accountId: actor.accountId },
    });
    expect(rows).toHaveLength(10);
    for (const row of rows) {
      expect(recoveryCodes).not.toContain(row.codeHash);
      expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    }

    const actions = (await findAuditEvents(h, { actorAccountId: actor.accountId })).map(
      (e) => e.action,
    );
    expect(actions).toContain('mfa.enrollment_started');
    expect(actions).toContain('mfa.enrolled');

    // Re-provision while ENABLED → 409 MFA_ALREADY_ENROLLED.
    const reProvision = await api(h, 'POST', '/me/mfa/enrollment', {
      token: actor.accessToken,
    });
    expect(reProvision.status).toBe(409);
    expect(reProvision.body['code']).toBe('MFA_ALREADY_ENROLLED');
  });

  it('confirm without a pending enrollment → 409 MFA_NOT_ENROLLED', async () => {
    const actor = await createAccount(h);
    const confirm = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
      token: actor.accessToken,
      body: { code: '123456' },
    });
    expect(confirm.status).toBe(409);
    expect(confirm.body['code']).toBe('MFA_NOT_ENROLLED');
  });

  it('non-privileged roles may enroll voluntarily with identical behavior (FR-031)', async () => {
    const org = await createOrgWithOwner(h);
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');

    const provision = await api(h, 'POST', '/me/mfa/enrollment', {
      token: participant.accessToken,
    });
    expect(provision.status).toBe(200);
    const confirm = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
      token: participant.accessToken,
      body: { code: generateTotpCode(provision.body['secret'] as string) },
    });
    expect(confirm.status).toBe(200);
    expect(confirm.body['recoveryCodes']).toHaveLength(10);
  });
});
