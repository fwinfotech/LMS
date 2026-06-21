/**
 * T070 — US4-AS3 (second factor at sign-in — SC-006 sign-in half) and
 * US4-AS4 (recovery code single-use); TOTP clock drift ±1 step; MFA
 * failures count toward the 5-attempt lockout; expired challenge token.
 */
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotpCode, TOTP_PERIOD_SECONDS } from '../src/mfa/totp.js';
import {
  api,
  createAccount,
  createHarness,
  findAuditEvents,
  type Harness,
  type TestAccount,
} from './helpers.js';

interface EnrolledAccount extends TestAccount {
  secret: string;
  recoveryCodes: string[];
}

async function enroll(h: Harness): Promise<EnrolledAccount> {
  const actor = await createAccount(h);
  const provision = await api(h, 'POST', '/me/mfa/enrollment', {
    token: actor.accessToken,
  });
  const secret = provision.body['secret'] as string;
  const confirm = await api(h, 'POST', '/me/mfa/enrollment/confirm', {
    token: actor.accessToken,
    body: { code: generateTotpCode(secret) },
  });
  return {
    ...actor,
    secret,
    recoveryCodes: confirm.body['recoveryCodes'] as string[],
  };
}

describe('US4 — MFA sign-in challenge (T070)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('enrolled sign-in returns mfa_required (no session); a valid TOTP completes to a TokenPair (US4-AS3)', async () => {
    const actor = await enroll(h);
    const sessionsBefore = await h.prisma.session.count({
      where: { accountId: actor.accountId, revokedAt: null },
    });

    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    expect(signin.status).toBe(200);
    expect(signin.body['status']).toBe('mfa_required');
    expect(signin.body['mfaToken']).toBeTypeOf('string');
    expect(signin.body['accessToken']).toBeUndefined(); // NO session yet

    // No session created by the password step alone.
    const sessionsAfterPassword = await h.prisma.session.count({
      where: { accountId: actor.accountId, revokedAt: null },
    });
    expect(sessionsAfterPassword).toBe(sessionsBefore);

    const challenge = await api(h, 'POST', '/auth/mfa/challenge', {
      body: {
        mfaToken: signin.body['mfaToken'],
        code: generateTotpCode(actor.secret),
      },
    });
    expect(challenge.status).toBe(200);
    expect(challenge.body['status']).toBe('ok');
    expect(challenge.body['accessToken']).toBeTypeOf('string');

    const actions = (
      await findAuditEvents(h, { actorAccountId: actor.accountId })
    ).map((e) => e.action);
    expect(actions).toContain('mfa.challenge_succeeded');
  });

  it('an unused recovery code completes sign-in and is consumed permanently (US4-AS4)', async () => {
    const actor = await enroll(h);
    const recoveryCode = actor.recoveryCodes[0] as string;

    const firstSignin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    const first = await api(h, 'POST', '/auth/mfa/challenge', {
      body: { mfaToken: firstSignin.body['mfaToken'], recoveryCode },
    });
    expect(first.status).toBe(200);
    expect(first.body['status']).toBe('ok');

    const used = await findAuditEvents(h, {
      action: 'mfa.recovery_code_used',
      actorAccountId: actor.accountId,
    });
    expect(used).toHaveLength(1);

    // Second use of the SAME code → 401 INVALID_MFA_CODE.
    const secondSignin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    const second = await api(h, 'POST', '/auth/mfa/challenge', {
      body: { mfaToken: secondSignin.body['mfaToken'], recoveryCode },
    });
    expect(second.status).toBe(401);
    expect(second.body['code']).toBe('INVALID_MFA_CODE');
  });

  it('accepts codes within ±1 time step and rejects codes outside (clock-drift edge case)', async () => {
    const actor = await enroll(h);

    const oneStepOld = await api(h, 'POST', '/auth/mfa/challenge', {
      body: {
        mfaToken: (
          await api(h, 'POST', '/auth/signin', {
            body: { email: actor.email, password: actor.password },
          })
        ).body['mfaToken'],
        code: generateTotpCode(
          actor.secret,
          Date.now() - TOTP_PERIOD_SECONDS * 1000,
        ),
      },
    });
    expect(oneStepOld.status).toBe(200);

    const threeStepsOld = await api(h, 'POST', '/auth/mfa/challenge', {
      body: {
        mfaToken: (
          await api(h, 'POST', '/auth/signin', {
            body: { email: actor.email, password: actor.password },
          })
        ).body['mfaToken'],
        code: generateTotpCode(
          actor.secret,
          Date.now() - 3 * TOTP_PERIOD_SECONDS * 1000,
        ),
      },
    });
    expect(threeStepsOld.status).toBe(401);
    expect(threeStepsOld.body['code']).toBe('INVALID_MFA_CODE');
  });

  it('MFA failures count toward the 5-attempt lockout → 429 ACCOUNT_LOCKED (research assumption 4)', async () => {
    const actor = await enroll(h);
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    const mfaToken = signin.body['mfaToken'] as string;

    let lastStatus = 0;
    let lastBody: Record<string, unknown> = {};
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await api(h, 'POST', '/auth/mfa/challenge', {
        body: { mfaToken, code: '000000' },
      });
      lastStatus = response.status;
      lastBody = response.body;
    }
    expect(lastStatus).toBe(429);
    expect(lastBody['code']).toBe('ACCOUNT_LOCKED');

    // Subsequent password attempts are refused during the lock window too.
    const locked = await api(h, 'POST', '/auth/signin', {
      body: { email: actor.email, password: actor.password },
    });
    expect(locked.status).toBe(429);

    const events = await findAuditEvents(h, {
      action: 'account.locked_out',
      actorAccountId: actor.accountId,
    });
    expect(events.length).toBeGreaterThan(0);
  });

  it('an expired or forged challenge token → 401 INVALID_TOKEN (restart sign-in)', async () => {
    const actor = await enroll(h);

    const forged = await api(h, 'POST', '/auth/mfa/challenge', {
      body: { mfaToken: 'forged-token', code: generateTotpCode(actor.secret) },
    });
    expect(forged.status).toBe(401);
    expect(forged.body['code']).toBe('INVALID_TOKEN');

    // Properly signed but EXPIRED challenge token.
    const secret = new Uint8Array(
      Buffer.from(process.env['JWT_SECRET'] as string, 'base64'),
    );
    const expired = await new SignJWT({
      sub: actor.accountId,
      purpose: 'mfa_challenge',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 300)
      .sign(secret);

    const response = await api(h, 'POST', '/auth/mfa/challenge', {
      body: { mfaToken: expired, code: generateTotpCode(actor.secret) },
    });
    expect(response.status).toBe(401);
    expect(response.body['code']).toBe('INVALID_TOKEN');

    // An ACCESS token must never work as a challenge token (purpose claims).
    const wrongPurpose = await api(h, 'POST', '/auth/mfa/challenge', {
      body: {
        mfaToken: actor.accessToken,
        code: generateTotpCode(actor.secret),
      },
    });
    expect(wrongPurpose.status).toBe(401);
    expect(wrongPurpose.body['code']).toBe('INVALID_TOKEN');
  });
});
