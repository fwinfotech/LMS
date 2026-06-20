import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MfaChallengePayload, TokenService } from '../../auth/domain/ports';
import { InvalidMfaChallengeError, MfaEnrollmentRequiredError } from '../domain/errors';
import type { SignInPolicyReaderPort } from '../domain/ports';
import { MfaService } from './mfa.service';
import { SignInPolicyService } from './sign-in-policy.service';
import { SignInStepUpService } from './sign-in-step-up.service';

const clockAt = (iso: string) => ({ now: () => new Date(iso) });
const ID = { uuid: () => 'nonce-1' };

const reader = (values: Record<string, string>): SignInPolicyReaderPort => ({
  resolve: async () => values,
});

// A minimal TokenService stub: the challenge is an opaque JSON blob we can inspect/round-trip.
const tokenStub = (): TokenService =>
  ({
    signAccess: () => 'access',
    signRefresh: () => 'refresh',
    verifyAccess: () => {
      throw new Error('unused');
    },
    verifyRefresh: () => {
      throw new Error('unused');
    },
    signMfaChallenge: (p: MfaChallengePayload) => JSON.stringify(p),
    verifyMfaChallenge: (t: string) => JSON.parse(t) as MfaChallengePayload,
  }) as unknown as TokenService;

const makeMfa = (over: Partial<MfaService>): MfaService => over as unknown as MfaService;
const makeAuth = () =>
  ({
    issueSessionForAccount: vi.fn(async () => ({
      accessToken: 'a',
      refreshToken: 'r',
      sessionId: 's',
    })),
  }) as unknown as Parameters<typeof svcWith>[2];

const svcWith = (
  mfa: MfaService,
  policy: SignInPolicyService,
  auth: ConstructorParameters<typeof SignInStepUpService>[2],
  tokens: TokenService,
  clock = clockAt('2026-06-20T12:00:00Z'),
) => new SignInStepUpService(mfa, policy, auth, tokens, ID, clock);

describe('SignInStepUpService.decide (040 FR-009/012 — MFA step-up)', () => {
  it('a member with a CONFIRMED factor → challenge (no session), for either path', async () => {
    const mfa = makeMfa({ isActive: async () => true });
    const policy = new SignInPolicyService(reader({}), clockAt('2026-06-20T12:00:00Z'));
    const tokens = tokenStub();
    const svc = svcWith(mfa, policy, makeAuth(), tokens);

    for (const via of ['password', 'federation'] as const) {
      const d = await svc.decide('t1', 'a1', via);
      expect(d.kind).toBe('challenge');
      if (d.kind === 'challenge') {
        const payload = JSON.parse(d.challengeToken);
        expect(payload.scope).toBe('mfa_pending');
        expect(payload.accountId).toBe('a1');
        expect(payload.via).toBe(via);
      }
    }
  });

  it('no factor + MFA NOT required → full session (unchanged behaviour)', async () => {
    const mfa = makeMfa({ isActive: async () => false });
    const policy = new SignInPolicyService(reader({}), clockAt('2026-06-20T12:00:00Z'));
    const svc = svcWith(mfa, policy, makeAuth(), tokenStub());
    expect((await svc.decide('t1', 'a1', 'password')).kind).toBe('session');
  });

  it('no factor + MFA required but WITHIN the enrollment grace → full session this once', async () => {
    const mfa = makeMfa({ isActive: async () => false });
    const policy = new SignInPolicyService(
      reader({
        mfaRequired: 'true',
        mfaEnrollmentGraceDays: '7',
        mfaRequiredSince: '2026-06-20T00:00:00Z',
      }),
      clockAt('2026-06-23T00:00:00Z'),
    );
    const svc = svcWith(mfa, policy, makeAuth(), tokenStub(), clockAt('2026-06-23T00:00:00Z'));
    expect((await svc.decide('t1', 'a1', 'federation')).kind).toBe('session');
  });

  it('no factor + MFA required + grace ELAPSED → blocked with MfaEnrollmentRequiredError (fail closed)', async () => {
    const mfa = makeMfa({ isActive: async () => false });
    const policy = new SignInPolicyService(
      reader({
        mfaRequired: 'true',
        mfaEnrollmentGraceDays: '7',
        mfaRequiredSince: '2026-06-01T00:00:00Z',
      }),
      clockAt('2026-06-20T00:00:00Z'),
    );
    const svc = svcWith(mfa, policy, makeAuth(), tokenStub(), clockAt('2026-06-20T00:00:00Z'));
    await expect(svc.decide('t1', 'a1', 'password')).rejects.toBeInstanceOf(
      MfaEnrollmentRequiredError,
    );
  });
});

describe('SignInStepUpService.verify (040 FR-009)', () => {
  let auth: ReturnType<typeof makeAuth>;
  beforeEach(() => {
    auth = makeAuth();
  });

  it('a valid challenge + a passing code issues a full session', async () => {
    const mfa = makeMfa({ verifyAtSignIn: async () => true });
    const policy = new SignInPolicyService(reader({}), clockAt('2026-06-20T12:00:00Z'));
    const svc = svcWith(mfa, policy, auth, tokenStub());
    const challenge = JSON.stringify({
      scope: 'mfa_pending',
      accountId: 'a1',
      tenantId: 't1',
      via: 'password',
    });
    const pair = await svc.verify(challenge, '123456', 'dev', '1.2.3.4');
    expect(pair.accessToken).toBe('a');
    expect(auth.issueSessionForAccount).toHaveBeenCalledOnce();
  });

  it('a WRONG code fails closed (no session)', async () => {
    const mfa = makeMfa({ verifyAtSignIn: async () => false });
    const policy = new SignInPolicyService(reader({}), clockAt('2026-06-20T12:00:00Z'));
    const svc = svcWith(mfa, policy, auth, tokenStub());
    const challenge = JSON.stringify({
      scope: 'mfa_pending',
      accountId: 'a1',
      tenantId: 't1',
      via: 'password',
    });
    await expect(svc.verify(challenge, 'wrong', null, null)).rejects.toBeInstanceOf(
      InvalidMfaChallengeError,
    );
    expect(auth.issueSessionForAccount).not.toHaveBeenCalled();
  });

  it('an INVALID/expired challenge token fails closed before any code check', async () => {
    const verifyAtSignIn = vi.fn(async () => true);
    const mfa = makeMfa({ verifyAtSignIn });
    const policy = new SignInPolicyService(reader({}), clockAt('2026-06-20T12:00:00Z'));
    const tokens = {
      ...tokenStub(),
      verifyMfaChallenge: () => {
        throw new Error('expired');
      },
    } as unknown as TokenService;
    const svc = svcWith(mfa, policy, auth, tokens);
    await expect(svc.verify('garbage', '123456', null, null)).rejects.toBeInstanceOf(
      InvalidMfaChallengeError,
    );
    expect(verifyAtSignIn).not.toHaveBeenCalled();
    expect(auth.issueSessionForAccount).not.toHaveBeenCalled();
  });
});
