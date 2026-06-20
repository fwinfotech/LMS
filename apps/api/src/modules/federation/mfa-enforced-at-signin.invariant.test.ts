import { createHmac, randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { makeFederationHarness } from './__testkit__/harness';
import { MfaEnrollmentRequiredError } from './domain/errors';
import { FederatedAssertion } from './domain/federated-assertion';
import { IdentityProviderConfig } from './domain/identity-provider-config';
import type { OidcPort, SignInPolicyReaderPort } from './domain/ports';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');
const PW = 'correct1horse';

const oidcAsserting = (email: string): OidcPort => ({
  discoveryStart: async () => ({
    redirectUrl: 'https://idp',
    state: 's',
    nonce: 'n',
    pkceVerifier: 'v',
  }),
  exchangeCode: async () =>
    FederatedAssertion.fromClaims({
      externalSubject: 'sub-1',
      email,
      displayName: 'X',
      emailVerified: true,
    }),
});
const reader = (values: Record<string, string>): SignInPolicyReaderPort => ({
  resolve: async () => values,
});

/**
 * INV: MFA-ENFORCED-AT-SIGNIN (040 FR-009/012, SC-005). When MFA APPLIES — the member has a confirmed
 * second factor, OR the org requires MFA past the enrollment grace — NO full access/refresh session is ever
 * issued by the FIRST factor alone. Covers BOTH the password path (AuthService.login) and the federation
 * path (FederationService.completeOidc): a passing first factor yields a CHALLENGE (no session row) or a
 * fail-closed block, never a session. Only a passing second factor at step-up mints the session.
 */
describe.skipIf(!hasTestDb)('INV: MFA-ENFORCED-AT-SIGNIN', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedPasswordAccount = async (
    h: ReturnType<typeof makeFederationHarness>,
    tenantId: string,
    email: string,
  ): Promise<string> => {
    const reg = await h.auth.register(tenantId, email, PW);
    await h.auth.verifyEmail(reg.verificationToken);
    return reg.accountId;
  };

  const enrollMfa = async (h: ReturnType<typeof makeFederationHarness>, actor: Principal) => {
    const { otpauthUri } = await h.mfa.enroll(actor, actor.accountId);
    const secret = new URL(otpauthUri).searchParams.get('secret')!;
    await h.mfa.confirm(actor, currentTotp(secret, now));
    return secret;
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

  it('PASSWORD path: a member with an active factor never gets a session from the password alone', async () => {
    const tenantId = randomUUID();
    const email = `inv-pw-${randomUUID()}@x.io`;
    const h = makeFederationHarness({ oidc: oidcAsserting(email), policyReader: reader({}) });
    const accountId = await seedPasswordAccount(h, tenantId, email);
    const secret = await enrollMfa(h, { accountId, tenantId, role: 'learner' });

    const result = await h.auth.login(tenantId, email, PW, null, null);
    expect('mfaRequired' in result).toBe(true); // challenge, not a token pair
    expect(await db.session.count({ where: { tenantId, accountId } })).toBe(0); // INVARIANT

    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    await h.stepUp.verify(result.challengeToken, currentTotp(secret, now), null, null);
    expect(await db.session.count({ where: { tenantId, accountId } })).toBe(1); // only after step-up
  });

  it('FEDERATION path: a member with an active factor never gets a session from the assertion alone', async () => {
    const tenantId = randomUUID();
    const email = `inv-fed-${randomUUID()}@school.edu`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader({ jitEmailDomains: 'school.edu' }),
    });
    const providerId = await seedProvider(h, tenantId);
    // First sign-in JIT-creates + (no factor yet) issues a session.
    await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: await startFlow(h, tenantId, providerId) },
      null,
      null,
      'https://app',
    );
    const account = await db.account.findFirstOrThrow({ where: { tenantId, email } });
    const secret = await enrollMfa(h, { accountId: account.id, tenantId, role: 'learner' });
    const baseline = await db.session.count({ where: { tenantId, accountId: account.id } });

    const result = await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: await startFlow(h, tenantId, providerId) },
      null,
      null,
      'https://app',
    );
    expect('mfaRequired' in result).toBe(true);
    expect(await db.session.count({ where: { tenantId, accountId: account.id } })).toBe(baseline); // INVARIANT
    if (!('mfaRequired' in result)) throw new Error('expected challenge');
    await h.stepUp.verify(result.challengeToken, currentTotp(secret, now), null, null);
    expect(await db.session.count({ where: { tenantId, accountId: account.id } })).toBe(
      baseline + 1,
    );
  });

  it('org requires MFA past the grace with NO factor: BOTH paths fail closed with no session', async () => {
    const tenantId = randomUUID();
    const pwEmail = `inv-enf-pw-${randomUUID()}@school.edu`;
    // A DISTINCT email for the federation path so it JIT-provisions (rather than matching the local
    // password account, which would correctly demand proof-of-control first) and reaches the step-up gate.
    const fedEmail = `inv-enf-fed-${randomUUID()}@school.edu`;
    const policy = reader({
      mfaRequired: 'true',
      mfaEnrollmentGraceDays: '7',
      mfaRequiredSince: '2026-06-01T00:00:00Z',
      jitEmailDomains: 'school.edu',
    });
    const h = makeFederationHarness({ oidc: oidcAsserting(fedEmail), policyReader: policy });
    await seedPasswordAccount(h, tenantId, pwEmail);

    // password path blocks
    await expect(h.auth.login(tenantId, pwEmail, PW, null, null)).rejects.toBeInstanceOf(
      MfaEnrollmentRequiredError,
    );
    // federation path blocks too (the JIT account may be created but yields no session)
    const providerId = await seedProvider(h, tenantId);
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: await startFlow(h, tenantId, providerId) },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(MfaEnrollmentRequiredError);
    expect(await db.session.count({ where: { tenantId } })).toBe(0); // INVARIANT
  });
});

// Independent RFC 6238 TOTP for the test.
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
