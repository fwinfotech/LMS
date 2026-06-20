import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { makeFederationHarness } from './__testkit__/harness';
import { ConsentRequiredFederationError, JitNotAllowedError } from './domain/errors';
import { FederatedAssertion } from './domain/federated-assertion';
import { IdentityProviderConfig } from './domain/identity-provider-config';
import type { OidcPort, SignInPolicyReaderPort } from './domain/ports';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');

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
const reader = (jitDomains: string): SignInPolicyReaderPort => ({
  resolve: async () => ({ jitEmailDomains: jitDomains }),
});

describe.skipIf(!hasTestDb)('Federation + MFA end-to-end (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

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
          scopes: ['openid', 'email'],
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

  it('first federated sign-in JIT-creates exactly one learner + a session; a second reaches the same account', async () => {
    const tenantId = randomUUID();
    const email = `learner-${randomUUID()}@school.edu`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader('school.edu'),
    });
    const providerId = await seedProvider(h, tenantId);

    const state1 = await startFlow(h, tenantId, providerId);
    const result = await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: state1 },
      null,
      null,
      'https://app',
    );
    if ('mfaRequired' in result) throw new Error('unexpected MFA challenge for a non-MFA member');
    expect(result.accessToken.length).toBeGreaterThan(10);
    const accounts = await db.account.findMany({ where: { tenantId, email } });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]!.role).toBe('learner');

    // a second sign-in (new flow) reaches the SAME account — no duplicate
    const state2 = await startFlow(h, tenantId, providerId);
    await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: state2 },
      null,
      null,
      'https://app',
    );
    expect(await db.account.count({ where: { tenantId, email } })).toBe(1);
    expect(await db.federatedIdentityLink.count({ where: { tenantId } })).toBe(1);
  });

  it('JIT is refused for a domain not on the allow-list (JIT_NOT_ALLOWED) — no account, no session', async () => {
    const tenantId = randomUUID();
    const email = `x-${randomUUID()}@other.com`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader('school.edu'),
    });
    const providerId = await seedProvider(h, tenantId);
    const stateA = await startFlow(h, tenantId, providerId);
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: stateA },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(JitNotAllowedError);
    expect(await db.account.count({ where: { tenantId, email } })).toBe(0);
    expect(await db.session.count({ where: { tenantId } })).toBe(0);
  });

  it('a minor without satisfied guardian consent is denied fail-closed (CONSENT_REQUIRED)', async () => {
    const tenantId = randomUUID();
    const email = `minor-${randomUUID()}@school.edu`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: reader('school.edu'),
      minorGate: { isFederatedSignInAllowed: async () => false },
    });
    const providerId = await seedProvider(h, tenantId);
    const stateB = await startFlow(h, tenantId, providerId);
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: stateB },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(ConsentRequiredFederationError);
    // the JIT account may exist but NO usable session was granted (fail-closed)
    expect(await db.session.count({ where: { tenantId } })).toBe(0);
  });

  it('MFA enroll → confirm → challenge with a code, then a recovery code single-use', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    await db.account.create({
      data: {
        id: accountId,
        tenantId,
        email: `m-${accountId}@x.io`,
        passwordHash: 'argon$h',
        role: 'learner',
        status: 'active',
        emailVerified: true,
      },
    });
    const h = makeFederationHarness({
      oidc: oidcAsserting('unused@x.io'),
      policyReader: reader(''),
    });
    const actor: Principal = { accountId, tenantId, role: 'learner' };

    const { otpauthUri } = await h.mfa.enroll(actor, 'm@x.io');
    expect(otpauthUri).toContain('otpauth://');
    // derive a valid current code from the sealed seed to confirm
    const secret = new URL(otpauthUri).searchParams.get('secret')!;
    const code = currentTotp(secret, now);
    const { recoveryCodes } = await h.mfa.confirm(actor, code);
    expect(recoveryCodes).toHaveLength(10);
    expect(await h.mfa.isActive(tenantId, accountId)).toBe(true);

    // challenge with a recovery code (single-use)
    const rc = recoveryCodes[0]!;
    expect(await h.mfa.verifyAtSignIn(tenantId, accountId, rc)).toBe(true);
    expect(await h.mfa.remainingRecoveryCodes(actor)).toBe(9);
    expect(await h.mfa.verifyAtSignIn(tenantId, accountId, rc)).toBe(false); // spent
  });
});

// Independent RFC 6238 TOTP for the test (mirrors the domain TotpSecret to derive a valid current code).
import { createHmac } from 'node:crypto';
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
