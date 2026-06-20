import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { makeFederationHarness } from './__testkit__/harness';
import { FederationFailedError } from './domain/errors';
import { FederatedAssertion } from './domain/federated-assertion';
import { IdentityProviderConfig } from './domain/identity-provider-config';
import type { OidcPort, SignInPolicyReaderPort } from './domain/ports';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');
const policyReader: SignInPolicyReaderPort = {
  resolve: async () => ({ jitEmailDomains: 'school.edu' }),
};

/**
 * INV-4 ASSERTION-FAIL-CLOSED (040 FR-004, SC-003): a failed/cancelled/expired/replayed/tampered provider
 * return — and a replayed single-use FederationFlow — grant ZERO sessions. The refusal is generic and
 * reveals nothing.
 */
describe.skipIf(!hasTestDb)('INV: ASSERTION-FAIL-CLOSED', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seed = async (oidc: OidcPort) => {
    const tenantId = randomUUID();
    const h = makeFederationHarness({ oidc, policyReader });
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
    await h.fedRepo.createFlow({
      id: randomUUID(),
      tenantId,
      providerId: provider.id,
      state: 's',
      nonce: 'n',
      pkceVerifier: 'v',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    return { h, tenantId, providerId: provider.id };
  };

  it('a tampered/failed assertion (adapter throws) grants no session', async () => {
    const oidc: OidcPort = {
      discoveryStart: async () => ({ redirectUrl: '', state: 's', nonce: 'n', pkceVerifier: 'v' }),
      exchangeCode: async () => {
        throw new Error('signature mismatch');
      },
    };
    const { h, tenantId, providerId } = await seed(oidc);
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: 's' },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(FederationFailedError);
    expect(await db.session.count({ where: { tenantId } })).toBe(0);
  });

  it('a replayed callback (consumed single-use flow) grants no second session', async () => {
    const email = `new-${randomUUID()}@school.edu`;
    const oidc: OidcPort = {
      discoveryStart: async () => ({ redirectUrl: '', state: 's', nonce: 'n', pkceVerifier: 'v' }),
      exchangeCode: async () =>
        FederatedAssertion.fromClaims({
          externalSubject: 'sub-1',
          email,
          displayName: 'X',
          emailVerified: true,
        }),
    };
    const { h, tenantId, providerId } = await seed(oidc);
    // first sign-in JIT-creates + issues exactly one session
    await h.federation.completeOidc(
      tenantId,
      providerId,
      { code: 'c', state: 's' },
      null,
      null,
      'https://app',
    );
    const after1 = await db.session.count({ where: { tenantId } });
    expect(after1).toBe(1);
    // replay with the same (now consumed) flow state is refused — no second session
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: 's' },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(FederationFailedError);
    expect(await db.session.count({ where: { tenantId } })).toBe(1);
  });
});
