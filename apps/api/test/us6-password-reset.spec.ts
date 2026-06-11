/**
 * T088 — US6-AS3..AS6: no-enumeration forgot; single-use 60-min reset link;
 * reset/change revoke other sessions + notify; MFA never bypassed by a
 * reset; forced reset by Owner/Admin (FR-004, FR-005).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotpCode } from '../src/mfa/totp.js';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  signin,
  uniqueEmail,
  type Harness,
} from './helpers.js';

const NEW_PASSWORD = 'a fresh compliant passphrase 9';

describe('US6 — self-service password reset (T088)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('forgot → 202 always; the emailed single-use link sets a compliant password; both ends audited (US6-AS3)', async () => {
    const actor = await createAccount(h);

    const forgot = await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    expect(forgot.status).toBe(202);

    const message = h.mailbox.lastTo(actor.email, 'password_reset');
    expect(message).toBeDefined();
    const token = message?.data['token'] as string;

    const reset = await api(h, 'POST', '/auth/password/reset', {
      body: { token, newPassword: NEW_PASSWORD },
    });
    expect(reset.status).toBe(200);
    expect(reset.body['reset']).toBe(true);

    // New password works; old does not.
    const oldSignin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    expect(oldSignin.status).toBe(401);
    const newSignin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: NEW_PASSWORD },
    });
    expect(newSignin.status).toBe(200);

    const actions = (
      await findAuditEvents(h, { actorAccountId: actor.accountId })
    ).map((e) => e.action);
    expect(actions).toContain('account.password_reset_requested');
    expect(actions).toContain('account.password_reset_completed');

    // Holder notified about the completed reset.
    expect(h.mailbox.lastTo(actor.email, 'security_notice')).toBeDefined();
  });

  it('a reset link is single-use and time-limited (US6-AS4)', async () => {
    const actor = await createAccount(h);
    await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    const token = h.mailbox.lastTo(actor.email, 'password_reset')?.data[
      'token'
    ] as string;

    expect(
      (
        await api(h, 'POST', '/auth/password/reset', {
          body: { token, newPassword: NEW_PASSWORD },
        })
      ).status,
    ).toBe(200);

    // Second use → 409 TOKEN_ALREADY_USED.
    const reuse = await api(h, 'POST', '/auth/password/reset', {
      body: { token, newPassword: 'another compliant phrase 42' },
    });
    expect(reuse.status).toBe(409);
    expect(reuse.body['code']).toBe('TOKEN_ALREADY_USED');

    // Expired link → 409 TOKEN_EXPIRED.
    await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    const expiredToken = h.mailbox.lastTo(actor.email, 'password_reset')?.data[
      'token'
    ] as string;
    await h.prisma.verificationToken.updateMany({
      where: { accountId: actor.accountId, purpose: 'PASSWORD_RESET', usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await api(h, 'POST', '/auth/password/reset', {
      body: { token: expiredToken, newPassword: NEW_PASSWORD },
    });
    expect(expired.status).toBe(409);
    expect(expired.body['code']).toBe('TOKEN_EXPIRED');
  });

  it('reset revokes ALL sessions; POST /me/password revokes all OTHER sessions; holder notified (US6-AS5)', async () => {
    // --- reset: all sessions die.
    const actor = await createAccount(h);
    const second = await signin(h, actor.email, actor.password);
    await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    const token = h.mailbox.lastTo(actor.email, 'password_reset')?.data[
      'token'
    ] as string;
    await api(h, 'POST', '/auth/password/reset', {
      body: { token, newPassword: NEW_PASSWORD },
    });
    expect(
      (await api(h, 'GET', '/me', { token: actor.accessToken })).status,
    ).toBe(401);
    expect(
      (await api(h, 'GET', '/me', { token: second.accessToken })).status,
    ).toBe(401);

    // --- change: the current session survives; others die.
    const changer = await createAccount(h);
    const other = await signin(h, changer.email, changer.password);
    const change = await api(h, 'POST', '/me/password', {
      token: changer.accessToken,
      body: {
        currentPassword: changer.password,
        newPassword: 'changed compliant phrase 77',
      },
    });
    expect(change.status).toBe(200);
    expect(
      (await api(h, 'GET', '/me', { token: changer.accessToken })).status,
    ).toBe(200); // current session kept
    expect(
      (await api(h, 'GET', '/me', { token: other.accessToken })).status,
    ).toBe(401); // other session revoked
    expect(h.mailbox.lastTo(changer.email, 'security_notice')).toBeDefined();

    // Wrong current password → 401 INVALID_CREDENTIALS.
    const wrong = await api(h, 'POST', '/me/password', {
      token: changer.accessToken,
      body: { currentPassword: 'not-the-password-1', newPassword: NEW_PASSWORD },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body['code']).toBe('INVALID_CREDENTIALS');
  });

  it('an MFA-enrolled account still gets mfa_required after a reset — never bypassed (US6-AS6, FR-004)', async () => {
    const actor = await createAccount(h);
    // Enroll MFA via the API.
    const provision = await api(h, 'POST', '/me/mfa/enrollment', {
      token: actor.accessToken,
    });
    const secret = provision.body['secret'] as string;
    await api(h, 'POST', '/me/mfa/enrollment/confirm', {
      token: actor.accessToken,
      body: { code: generateTotpCode(secret) },
    });

    // Reset the password.
    await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    const token = h.mailbox.lastTo(actor.email, 'password_reset')?.data[
      'token'
    ] as string;
    const reset = await api(h, 'POST', '/auth/password/reset', {
      body: { token, newPassword: NEW_PASSWORD },
    });
    expect(reset.status).toBe(200);

    // MFA untouched: next sign-in requires the second factor.
    const next = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: NEW_PASSWORD },
    });
    expect(next.status).toBe(200);
    expect(next.body['status']).toBe('mfa_required');

    const complete = await api(h, 'POST', '/auth/mfa/challenge', {
      body: { mfaToken: next.body['mfaToken'], code: generateTotpCode(secret) },
    });
    expect(complete.status).toBe(200);
  });

  it('forced reset by an Owner dispatches the email, revokes target sessions, and is audited', async () => {
    const org = await createOrgWithOwner(h);
    const email = uniqueEmail('forced');

    // Invite + accept a real member (needs a real session to prove revocation).
    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'PARTICIPANT' },
    });
    expect(invite.status).toBe(201);
    const member = await createAccount(h, { email });
    const inviteToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;
    const accept = await api(h, 'POST', `/invitations/${inviteToken}/accept`, {
      token: member.accessToken,
      body: {},
    });
    const membershipId = (accept.body['membership'] as { id: string }).id;

    const forced = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/members/${membershipId}/password-reset`,
      { token: org.owner.accessToken },
    );
    expect(forced.status).toBe(202);

    // Reset email dispatched to the member; their sessions are gone.
    expect(h.mailbox.lastTo(email, 'password_reset')).toBeDefined();
    expect(
      (await api(h, 'GET', '/me', { token: member.accessToken })).status,
    ).toBe(401);

    const events = await findAuditEvents(h, {
      action: 'member.password_reset_forced',
      targetId: membershipId,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorAccountId).toBe(org.owner.accountId);

    // The emailed link completes the reset.
    const resetToken = h.mailbox.lastTo(email, 'password_reset')?.data[
      'token'
    ] as string;
    const reset = await api(h, 'POST', '/auth/password/reset', {
      body: { token: resetToken, newPassword: NEW_PASSWORD },
    });
    expect(reset.status).toBe(200);
  });
});
