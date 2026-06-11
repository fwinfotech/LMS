/**
 * T087 — US6-AS1 (policy with specific typed reasons at every password-set
 * point — FR-002) and US6-AS2 (5-failure/15-minute lockout with audit +
 * notification; success resets the counter — FR-003).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createAccount,
  createHarness,
  findAuditEvents,
  PASSWORD,
  signupVerified,
  uniqueEmail,
  type Harness,
} from './helpers.js';

function signupBody(email: string, password: string) {
  return {
    email,
    displayName: 'Policy Probe',
    password,
    termsVersion: '2026-06-01',
  };
}

describe('US6 — password policy & lockout (T087)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('rejects 11 chars (too_short), 129 chars (too_long), breached (compromised); accepts a compliant 12-char password (US6-AS1)', async () => {
    const tooShort = await api(h, 'POST', '/auth/signup', {
      body: signupBody(uniqueEmail('p1'), 'a'.repeat(11)),
    });
    expect(tooShort.status).toBe(400);
    expect(tooShort.body['code']).toBe('PASSWORD_POLICY_VIOLATION');
    expect(
      (tooShort.body['details'] as Record<string, unknown>)['reason'],
    ).toBe('too_short');

    const tooLong = await api(h, 'POST', '/auth/signup', {
      body: signupBody(uniqueEmail('p2'), 'a'.repeat(129)),
    });
    expect(tooLong.status).toBe(400);
    expect(
      (tooLong.body['details'] as Record<string, unknown>)['reason'],
    ).toBe('too_long');

    // 13-char password from the bundled breach list.
    const compromised = await api(h, 'POST', '/auth/signup', {
      body: signupBody(uniqueEmail('p3'), 'password12345'),
    });
    expect(compromised.status).toBe(400);
    expect(
      (compromised.body['details'] as Record<string, unknown>)['reason'],
    ).toBe('compromised');

    const accepted = await api(h, 'POST', '/auth/signup', {
      body: signupBody(uniqueEmail('p4'), 'a'.repeat(12)),
    });
    expect(accepted.status).toBe(201);
  });

  it('enforces the identical policy at change and reset (US6-AS1 "every point")', async () => {
    const actor = await createAccount(h);

    // Change: too short.
    const change = await api(h, 'POST', '/me/password', {
      token: actor.accessToken,
      body: { currentPassword: actor.password, newPassword: 'short11chars'.slice(0, 11) },
    });
    expect(change.status).toBe(400);
    expect(change.body['code']).toBe('PASSWORD_POLICY_VIOLATION');

    // Change: compromised.
    const changeBreached = await api(h, 'POST', '/me/password', {
      token: actor.accessToken,
      body: { currentPassword: actor.password, newPassword: 'password123456' },
    });
    expect(changeBreached.status).toBe(400);
    expect(
      (changeBreached.body['details'] as Record<string, unknown>)['reason'],
    ).toBe('compromised');

    // Reset path: request a reset link, then try a breached password.
    await api(h, 'POST', '/auth/password/forgot', {
      body: { email: actor.email },
    });
    const resetToken = h.mailbox.lastTo(actor.email, 'password_reset')?.data[
      'token'
    ] as string;
    const reset = await api(h, 'POST', '/auth/password/reset', {
      body: { token: resetToken, newPassword: 'password123456' },
    });
    expect(reset.status).toBe(400);
    expect(
      (reset.body['details'] as Record<string, unknown>)['reason'],
    ).toBe('compromised');
  });

  it('locks the account after 5 consecutive failures: 429 + Retry-After ≈ 900 s, audited, holder notified; success resets the counter (US6-AS2)', async () => {
    const { email, accountId } = await signupVerified(h, {
      email: uniqueEmail('lockout'),
    });

    // Four failures — still 401.
    for (let i = 0; i < 4; i += 1) {
      const response = await api(h, 'POST', '/auth/signin', {
        body: { email, password: 'definitely-wrong-pass' },
      });
      expect(response.status).toBe(401);
      expect(response.body['code']).toBe('INVALID_CREDENTIALS');
    }

    // Fifth failure trips the lock → 429 + Retry-After.
    const fifth = await api(h, 'POST', '/auth/signin', {
      body: { email, password: 'definitely-wrong-pass' },
    });
    expect(fifth.status).toBe(429);
    expect(fifth.body['code']).toBe('ACCOUNT_LOCKED');
    const retryAfter = Number(fifth.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(840);
    expect(retryAfter).toBeLessThanOrEqual(900);

    // Attempts during the lock are refused — even with the RIGHT password.
    const during = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    expect(during.status).toBe(429);

    // Lockout audited + notification dispatched (FR-003).
    const events = await findAuditEvents(h, {
      action: 'account.locked_out',
      actorAccountId: accountId,
    });
    expect(events.length).toBe(1);
    expect(h.mailbox.lastTo(email, 'lockout_notice')).toBeDefined();

    // Clear the lock (time travel) and verify success resets the counter.
    await h.prisma.account.update({
      where: { id: accountId },
      data: { lockedUntil: null },
    });
    const success = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    expect(success.status).toBe(200);

    const account = await h.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
    });
    expect(account.failedSignInCount).toBe(0);

    // Counter reset: four NEW failures do not lock again.
    for (let i = 0; i < 4; i += 1) {
      await api(h, 'POST', '/auth/signin', {
        body: { email, password: 'wrong-once-more' },
      });
    }
    const stillAllowed = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    expect(stillAllowed.status).toBe(200);
  });
});
