/**
 * T071 — US4-AS5 (regeneration invalidates ALL priors) and US4-AS6
 * (Owner/Admin-initiated MFA reset with target restrictions — FR-032);
 * voluntary disable refused for Owner/Admin (409 MFA_REQUIRED_FOR_ROLE).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotpCode } from '../src/mfa/totp.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';

/** Enrolls the given access-token holder; returns secret + recovery codes. */
async function enrollWithToken(
  h: Harness,
  accessToken: string,
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const provision = await api(h, 'POST', '/me/mfa/enrollment', {
    token: accessToken,
  });
  const secret = provision.body['secret'] as string;
  const confirm = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
    token: accessToken,
    body: { code: generateTotpCode(secret) },
  });
  return {
    secret,
    recoveryCodes: confirm.body['recoveryCodes'] as string[],
  };
}

describe('US4 — recovery-code regeneration & MFA reset (T071)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('regeneration issues 10 new codes and invalidates ALL priors (US4-AS5)', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'HOST');
    const { secret, recoveryCodes: oldCodes } = await enrollWithToken(
      h,
      member.accessToken,
    );

    const regen = await api(h, 'POST', '/me/mfa/recovery-codes/regenerate', {
      token: member.accessToken,
      body: { code: generateTotpCode(secret) },
    });
    expect(regen.status).toBe(200);
    const newCodes = regen.body['recoveryCodes'] as string[];
    expect(newCodes).toHaveLength(10);
    expect(newCodes.some((code) => oldCodes.includes(code))).toBe(false);

    // Exactly 10 unused rows remain; every prior hash is gone.
    const rows = await h.prisma.mfaRecoveryCode.findMany({
      where: { accountId: member.accountId },
    });
    expect(rows).toHaveLength(10);

    const events = await findAuditEvents(h, {
      action: 'mfa.recovery_codes_regenerated',
      actorAccountId: member.accountId,
    });
    expect(events).toHaveLength(1);

    // Re-auth required: a wrong TOTP cannot regenerate (FR-030).
    const wrong = await api(h, 'POST', '/me/mfa/recovery-codes/regenerate', {
      token: member.accessToken,
      body: { code: '000000' },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body['code']).toBe('INVALID_MFA_CODE');
  });

  it('Owner resets any member; the reset removes factor + codes and grants no access (US4-AS6, FR-032)', async () => {
    const member = await seedMemberWithSession(h, org.orgId, 'ASSISTANT');
    await enrollWithToken(h, member.accessToken);

    const reset = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/members/${member.membershipId}/mfa-reset`,
      { token: org.owner.accessToken },
    );
    expect(reset.status).toBe(204);

    const account = await h.prisma.account.findUniqueOrThrow({
      where: { id: member.accountId },
    });
    expect(account.mfaState).toBe('DISABLED');
    expect(account.mfaSecretEnc).toBeNull();
    expect(
      await h.prisma.mfaRecoveryCode.count({
        where: { accountId: member.accountId },
      }),
    ).toBe(0);

    // The reset grants no access — the member must re-enroll from scratch.
    const reProvision = await api(h, 'POST', '/me/mfa/enrollment', {
      token: member.accessToken,
    });
    expect(reProvision.status).toBe(200);

    // mfa.reset audited with actor ≠ target.
    const events = await findAuditEvents(h, {
      action: 'mfa.reset',
      targetId: member.accountId,
    });
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.actorAccountId).toBe(org.owner.accountId);
    expect(events[0]?.actorAccountId).not.toBe(member.accountId);

    // Resetting an un-enrolled member → 409 MFA_NOT_ENROLLED.
    const fresh = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const notEnrolled = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/members/${fresh.membershipId}/mfa-reset`,
      { token: org.owner.accessToken },
    );
    expect(notEnrolled.status).toBe(409);
    expect(notEnrolled.body['code']).toBe('MFA_NOT_ENROLLED');
  });

  it('Admin may reset non-privileged members only; targeting Owner/Admin → 403 (US4-AS6)', async () => {
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    await enrollWithToken(h, participant.accessToken);

    // Non-privileged target: allowed.
    const allowed = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/members/${participant.membershipId}/mfa-reset`,
      { token: admin.accessToken },
    );
    expect(allowed.status).toBe(204);

    // Privileged target: refused + audited.
    const otherAdmin = await seedMemberWithSession(h, org.orgId, 'ADMIN', {
      mfaEnabled: true,
    });
    const denied = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/members/${otherAdmin.membershipId}/mfa-reset`,
      { token: admin.accessToken },
    );
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('PERMISSION_DENIED');

    const account = await h.prisma.account.findUniqueOrThrow({
      where: { id: otherAdmin.accountId },
    });
    expect(account.mfaState).toBe('ENABLED'); // unchanged
  });

  it('voluntary disable works for optional roles but is refused for Owner/Admin (FR-031/FR-028)', async () => {
    // PARTICIPANT: disable allowed.
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const enrolled = await enrollWithToken(h, participant.accessToken);
    const disable = await api(h, 'DELETE', '/me/mfa', {
      token: participant.accessToken,
      body: { code: generateTotpCode(enrolled.secret) },
    });
    expect(disable.status).toBe(204);
    const account = await h.prisma.account.findUniqueOrThrow({
      where: { id: participant.accountId },
    });
    expect(account.mfaState).toBe('DISABLED');
    expect(account.mfaSecretEnc).toBeNull();

    // OWNER: refused — 409 MFA_REQUIRED_FOR_ROLE.
    const orgOwner = await seedMemberWithSession(h, org.orgId, 'OWNER');
    const ownerEnrollment = await enrollWithToken(h, orgOwner.accessToken);
    const refused = await api(h, 'DELETE', '/me/mfa', {
      token: orgOwner.accessToken,
      body: { code: generateTotpCode(ownerEnrollment.secret) },
    });
    expect(refused.status).toBe(409);
    expect(refused.body['code']).toBe('MFA_REQUIRED_FOR_ROLE');
  });
});
