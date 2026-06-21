/**
 * T029 — Foundational auth-core integration suite (FR-001, FR-005, FR-006,
 * FR-041): signup → verify → signin → /me; duplicate signup 409; token
 * single-use; refresh rotation + reuse detection; signout; no-enumeration
 * 202s; audit rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  findAuditEvents,
  PASSWORD,
  signupVerified,
  uniqueEmail,
  type Harness,
} from './helpers.js';

describe('auth core (T029)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('signup → verify → signin → GET /me happy path with audit trail', async () => {
    const email = uniqueEmail('core');
    const signup = await api(h, 'POST', '/auth/signup', {
      body: {
        email,
        displayName: 'Core User',
        password: PASSWORD,
        termsVersion: '2026-06-01',
      },
    });
    expect(signup.status).toBe(201);
    const account = signup.body['account'] as Record<string, unknown>;
    expect(account['email']).toBe(email);
    expect(account['emailVerified']).toBe(false);
    // FR-043 — no credentials in any payload.
    expect(JSON.stringify(signup.body)).not.toContain('passwordHash');

    // Verification email captured (raw token only in the email channel).
    const message = h.mailbox.lastTo(email, 'verification');
    expect(message).toBeDefined();

    const verify = await api(h, 'POST', '/auth/verify-email', {
      body: { token: message?.data['token'] },
    });
    expect(verify.status).toBe(200);
    expect(verify.body['verified']).toBe(true);

    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    expect(signin.status).toBe(200);
    expect(signin.body['status']).toBe('ok');
    expect(signin.body['accessToken']).toBeTypeOf('string');
    expect(signin.body['refreshToken']).toBeTypeOf('string');
    expect(signin.body['membership']).toBeNull();

    const me = await api(h, 'GET', '/me', {
      token: signin.body['accessToken'] as string,
    });
    expect(me.status).toBe(200);
    expect((me.body['account'] as Record<string, unknown>)['email']).toBe(
      email,
    );
    expect(me.body['membership']).toBeNull();

    // FR-006/FR-041 audit rows.
    const accountId = account['id'] as string;
    const actions = (
      await findAuditEvents(h, { actorAccountId: accountId })
    ).map((e) => e.action);
    expect(actions).toContain('account.created');
    expect(actions).toContain('terms.accepted');
    expect(actions).toContain('account.email_verified');
    expect(actions).toContain('account.signin_succeeded');
  });

  it('signup is refused for a duplicate email — case-insensitively (409)', async () => {
    const email = uniqueEmail('dup');
    await signupVerified(h, { email });
    const again = await api(h, 'POST', '/auth/signup', {
      body: {
        email: email.toUpperCase(),
        displayName: 'Dup',
        password: PASSWORD,
        termsVersion: '2026-06-01',
      },
    });
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('verify-email tokens are single-use (409 TOKEN_ALREADY_USED) and unknown tokens 400', async () => {
    const email = uniqueEmail('verify');
    await api(h, 'POST', '/auth/signup', {
      body: {
        email,
        displayName: 'V',
        password: PASSWORD,
        termsVersion: '2026-06-01',
      },
    });
    const token = h.mailbox.lastTo(email, 'verification')?.data['token'];
    expect((await api(h, 'POST', '/auth/verify-email', { body: { token } })).status).toBe(200);

    const reuse = await api(h, 'POST', '/auth/verify-email', {
      body: { token },
    });
    expect(reuse.status).toBe(409);
    expect(reuse.body['code']).toBe('TOKEN_ALREADY_USED');

    const garbage = await api(h, 'POST', '/auth/verify-email', {
      body: { token: 'garbage-token' },
    });
    expect(garbage.status).toBe(400);
    expect(garbage.body['code']).toBe('INVALID_TOKEN');
  });

  it('refresh rotates; reusing the rotated token revokes the session (audited)', async () => {
    const { email, accountId } = await signupVerified(h, {
      email: uniqueEmail('rotate'),
    });
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    const firstRefresh = signin.body['refreshToken'] as string;

    const rotated = await api(h, 'POST', '/auth/refresh', {
      body: { refreshToken: firstRefresh },
    });
    expect(rotated.status).toBe(200);
    const secondRefresh = rotated.body['refreshToken'] as string;
    expect(secondRefresh).not.toBe(firstRefresh);

    // Reuse of the OLD token → 401 + whole session revoked + audited.
    const reuse = await api(h, 'POST', '/auth/refresh', {
      body: { refreshToken: firstRefresh },
    });
    expect(reuse.status).toBe(401);
    expect(reuse.body['code']).toBe('INVALID_REFRESH_TOKEN');

    // The NEW token is dead too — the session is gone.
    const afterReuse = await api(h, 'POST', '/auth/refresh', {
      body: { refreshToken: secondRefresh },
    });
    expect(afterReuse.status).toBe(401);

    const events = await findAuditEvents(h, { actorAccountId: accountId });
    expect(events.map((e) => e.action)).toContain('session.reuse_detected');

    // Access token bound to the revoked session is refused (DB authority).
    const me = await api(h, 'GET', '/me', {
      token: signin.body['accessToken'] as string,
    });
    expect(me.status).toBe(401);
  });

  it('signout returns 204 and ends the session immediately', async () => {
    const { email, accountId } = await signupVerified(h, {
      email: uniqueEmail('signout'),
    });
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    const token = signin.body['accessToken'] as string;

    const signout = await api(h, 'POST', '/auth/signout', { token });
    expect(signout.status).toBe(204);

    const me = await api(h, 'GET', '/me', { token });
    expect(me.status).toBe(401);

    const actions = (
      await findAuditEvents(h, { actorAccountId: accountId })
    ).map((e) => e.action);
    expect(actions).toContain('account.signed_out');
    expect(actions).toContain('session.revoked');
  });

  it('forgot/resend endpoints return 202 with no enumeration signal', async () => {
    const unknown = await api(h, 'POST', '/auth/password/forgot', {
      body: { email: uniqueEmail('ghost') },
    });
    expect(unknown.status).toBe(202);

    const { email } = await signupVerified(h, { email: uniqueEmail('known') });
    const known = await api(h, 'POST', '/auth/password/forgot', {
      body: { email },
    });
    expect(known.status).toBe(202);
    expect(JSON.stringify(known.body)).toBe(JSON.stringify(unknown.body));

    const resendUnknown = await api(h, 'POST', '/auth/verify-email/resend', {
      body: { email: uniqueEmail('ghost2') },
    });
    expect(resendUnknown.status).toBe(202);
  });

  it('unverified accounts can sign in but cannot create an organization (assumption 7)', async () => {
    const email = uniqueEmail('unverified');
    await api(h, 'POST', '/auth/signup', {
      body: {
        email,
        displayName: 'U',
        password: PASSWORD,
        termsVersion: '2026-06-01',
      },
    });
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    expect(signin.status).toBe(200);

    const org = await api(h, 'POST', '/orgs', {
      token: signin.body['accessToken'] as string,
      body: { name: 'Should Not Exist' },
    });
    expect(org.status).toBe(403);
    expect(org.body['code']).toBe('EMAIL_NOT_VERIFIED');
  });
});
