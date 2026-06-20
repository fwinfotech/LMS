import { createHmac, randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { makeFederationHarness } from './__testkit__/harness';
import { InvalidMfaChallengeError, MfaEnrollmentRequiredError } from './domain/errors';
import { FederatedAssertion } from './domain/federated-assertion';
import { IdentityProviderConfig } from './domain/identity-provider-config';
import type { OidcPort, SignInPolicyReaderPort } from './domain/ports';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');
const PW = 'correct1horse';

const oidcAsserting = (email: string, subject = 'sub-1'): OidcPort => ({
  discoveryStart: async () => ({
    redirectUrl: 'https://idp',
    state: 's',
    nonce: 'n',
    pkceVerifier: 'v',
  }),
  exchangeCode: async () =>
    FederatedAssertion.fromClaims({
      externalSubject: subject,
      email,
      displayName: 'X',
      emailVerified: true,
    }),
});

const reader = (values: Record<string, string>): SignInPolicyReaderPort => ({
  resolve: async () => values,
});

describe.skipIf(!hasTestDb)('MFA step-up at sign-in (integration, 040 FR-009/012)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  // --- helpers ---

  const seedVerifiedPasswordAccount = async (tenantId: string, email: string): Promise<string> => {
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const reg = await h.auth.register(tenantId, email, PW);
    await h.auth.verifyEmail(reg.verificationToken);
    return reg.accountId;
  };

  const enrollAndConfirmMfa = async (
    h: ReturnType<typeof makeFederationHarness>,
    actor: Principal,
  ): Promise<{ secret: string; recoveryCodes: string[] }> => {
    const { otpauthUri } = await h.mfa.enroll(actor, actor.accountId);
    const secret = new URL(otpauthUri).searchParams.get('secret')!;
    const { recoveryCodes } = await h.mfa.confirm(actor, currentTotp(secret, now));
    return { secret, recoveryCodes };
  };

  const seedProvider = async (h: ReturnType<typeof makeFederationHarness>, tenantId: string) => {
    const provider = IdentityProviderConfig.configure({
      id: randomUUID(),
      tenantId,
      kind: 'oidc',
      displayName: 'Acme',
      configCiphertext: h.secretBox.seal(
        JSON.stringify({
          issuer: 'https://idp',
          clientId: 'c',
          clientSecret: 's',
          scopes: ['openid'],
        }),
      ),
      occurredAt: now,
    });
    provider.enable(now);
    await h.fedRepo.createProvider(provider);
    return provider.id;
  };
  const startFlow = async (
    h: ReturnType<typeof makeFederationHarness>,
    tenantId: string,
    providerId: string,
  ): Promise<string> => {
    const state = randomUUID();
    await h.fedRepo.createFlow({
      id: randomUUID(),
      tenantId,
      providerId,
      state,
      nonce: 'n',
      pkceVerifier: 'v',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    return state;
  };

  // --- password path ---

  it('password sign-in for a member with an active factor returns a CHALLENGE, not a full session', async () => {
    const tenantId = randomUUID();
    const email = `pw-${randomUUID()}@x.io`;
    const accountId = await seedVerifiedPasswordAccount(tenantId, email);
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const actor: Principal = { accountId, tenantId, role: 'learner' };
    const { secret } = await enrollAndConfirmMfa(h, actor);

    const result = await h.auth.login(tenantId, email, PW, null, null);
    expect('mfaRequired' in result).toBe(true);
    // NO session was created on the challenge.
    expect(await db.session.count({ where: { tenantId, accountId } })).toBe(0);

    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    // Step up with a valid TOTP → a full session is issued.
    const pair = await h.stepUp.verify(result.challengeToken, currentTotp(secret, now), null, null);
    expect('accessToken' in pair && pair.accessToken.length).toBeGreaterThan(10);
    expect(await db.session.count({ where: { tenantId, accountId } })).toBe(1);
  });

  it('a wrong / expired code at step-up is refused (no session)', async () => {
    const tenantId = randomUUID();
    const email = `pw2-${randomUUID()}@x.io`;
    const accountId = await seedVerifiedPasswordAccount(tenantId, email);
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const actor: Principal = { accountId, tenantId, role: 'learner' };
    await enrollAndConfirmMfa(h, actor);

    const result = await h.auth.login(tenantId, email, PW, null, null);
    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    await expect(
      h.stepUp.verify(result.challengeToken, '000000', null, null),
    ).rejects.toBeInstanceOf(InvalidMfaChallengeError);
    // a garbage challenge token also fails closed
    await expect(h.stepUp.verify('not-a-token', '123456', null, null)).rejects.toBeInstanceOf(
      InvalidMfaChallengeError,
    );
    expect(await db.session.count({ where: { tenantId, accountId } })).toBe(0);
  });

  it('a recovery code completes step-up and is single-use', async () => {
    const tenantId = randomUUID();
    const email = `rc-${randomUUID()}@x.io`;
    const accountId = await seedVerifiedPasswordAccount(tenantId, email);
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const actor: Principal = { accountId, tenantId, role: 'learner' };
    const { recoveryCodes } = await enrollAndConfirmMfa(h, actor);
    const code = recoveryCodes[0]!;

    const result = await h.auth.login(tenantId, email, PW, null, null);
    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    const pair = await h.stepUp.verify(result.challengeToken, code, null, null);
    expect('accessToken' in pair).toBe(true);
    expect(await h.mfa.remainingRecoveryCodes(actor)).toBe(recoveryCodes.length - 1);

    // the SAME recovery code can never complete a second step-up
    const result2 = await h.auth.login(tenantId, email, PW, null, null);
    if (!('mfaRequired' in result2)) throw new Error('expected challenge');
    await expect(h.stepUp.verify(result2.challengeToken, code, null, null)).rejects.toBeInstanceOf(
      InvalidMfaChallengeError,
    );
  });

  // --- federation path ---

  it('FEDERATED sign-in for a member with an active factor returns a CHALLENGE (no bypass)', async () => {
    const tenantId = randomUUID();
    const email = `fed-${randomUUID()}@school.edu`;
    // JIT-create the account through a first federated sign-in (no factor yet → full session).
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader({ jitEmailDomains: 'school.edu' }),
    });
    const providerId = await seedProvider(h, tenantId);
    const first = await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: await startFlow(h, tenantId, providerId) },
      null,
      null,
      'https://app',
    );
    if ('mfaRequired' in first) throw new Error('first sign-in should be a session');
    const account = await db.account.findFirstOrThrow({ where: { tenantId, email } });
    const actor: Principal = { accountId: account.id, tenantId, role: 'learner' };
    const { secret } = await enrollAndConfirmMfa(h, actor);

    // A subsequent federated sign-in must now CHALLENGE — the federation path is not a second-factor bypass.
    const sessionsBefore = await db.session.count({ where: { tenantId, accountId: account.id } });
    const result = await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: await startFlow(h, tenantId, providerId) },
      null,
      null,
      'https://app',
    );
    expect('mfaRequired' in result).toBe(true);
    expect(await db.session.count({ where: { tenantId, accountId: account.id } })).toBe(
      sessionsBefore,
    ); // no new session on the challenge
    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    const pair = await h.stepUp.verify(result.challengeToken, currentTotp(secret, now), null, null);
    expect('accessToken' in pair).toBe(true);
    expect(await db.session.count({ where: { tenantId, accountId: account.id } })).toBe(
      sessionsBefore + 1,
    );
  });

  it('a member with an active factor in a NON-enforcing org is still challenged', async () => {
    const tenantId = randomUUID();
    const email = `nonenf-${randomUUID()}@x.io`;
    const accountId = await seedVerifiedPasswordAccount(tenantId, email);
    // policyReader has NO mfaRequired — the challenge comes purely from the member's own active factor.
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const actor: Principal = { accountId, tenantId, role: 'learner' };
    await enrollAndConfirmMfa(h, actor);
    const result = await h.auth.login(tenantId, email, PW, null, null);
    expect('mfaRequired' in result).toBe(true);
  });

  // --- org requires MFA + grace elapsed + NO factor → enrollment required ---

  it('org requires MFA, grace elapsed, member has NO factor → MfaEnrollmentRequiredError (fail closed)', async () => {
    const tenantId = randomUUID();
    const email = `enf-${randomUUID()}@x.io`;
    await seedVerifiedPasswordAccount(tenantId, email);
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader({
        mfaRequired: 'true',
        mfaEnrollmentGraceDays: '7',
        mfaRequiredSince: '2026-06-01T00:00:00Z', // > 7 days before the 2026-06-20 harness clock
      }),
    });
    await expect(h.auth.login(tenantId, email, PW, null, null)).rejects.toBeInstanceOf(
      MfaEnrollmentRequiredError,
    );
    expect(await db.session.count({ where: { tenantId } })).toBe(0);
  });
});

// Independent RFC 6238 TOTP for the test (mirrors the domain TotpSecret to derive a valid current code).
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32Decode = (s: string): Buffer => {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/=+$/, '')) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
};
const currentTotp = (secret: string, at: Date): string => {
  const counter = Math.floor(at.getTime() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    (hmac[offset + 1]! << 16) |
    (hmac[offset + 2]! << 8) |
    hmac[offset + 3]!;
  return (bin % 1_000_000).toString().padStart(6, '0');
};
