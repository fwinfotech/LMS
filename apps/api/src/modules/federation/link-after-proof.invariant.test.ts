import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { makeFederationHarness } from './__testkit__/harness';
import { ProofRequiredError } from './domain/errors';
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

const policyReader = (jitDomains: string): SignInPolicyReaderPort => ({
  resolve: async () => ({ jitEmailDomains: jitDomains }),
});

/**
 * INV-2 LINK-AFTER-PROOF (040 FR-006, SC-002, anti-takeover): a provider-asserted email that matches an
 * EXISTING LOCAL (password) account grants NO session and binds NO FederatedIdentityLink until the member
 * proves control of that account. A forged/registered IdP email can never silently take over a local
 * account.
 */
describe.skipIf(!hasTestDb)('INV: LINK-AFTER-PROOF (anti-takeover)', () => {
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
  ) => {
    await h.fedRepo.createFlow({
      id: randomUUID(),
      tenantId,
      providerId,
      state: 's',
      nonce: 'n',
      pkceVerifier: 'v',
      expiresAt: new Date(now.getTime() + 60_000),
    });
  };

  it('a provider email matching a local password account is refused (PROOF_REQUIRED) — no session, no link', async () => {
    const tenantId = randomUUID();
    const email = `victim-${randomUUID()}@school.edu`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: policyReader('school.edu'),
    });
    const providerId = await seedProvider(h, tenantId);
    // an existing LOCAL (password) account owns the email
    const reg = await h.auth.register(tenantId, email, PW);
    await h.auth.verifyEmail(reg.verificationToken);

    await startFlow(h, tenantId, providerId);
    await expect(
      h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: 's' },
        null,
        null,
        'https://app',
      ),
    ).rejects.toBeInstanceOf(ProofRequiredError);

    // NO link was bound and NO session for the victim account exists
    const links = await h.fedRepo.listLinks(tenantId, reg.accountId);
    expect(links).toHaveLength(0);
    const sessions = await db.session.count({ where: { tenantId, accountId: reg.accountId } });
    expect(sessions).toBe(0);
  });

  it('proof-of-control with the correct password binds the link and issues a session', async () => {
    const tenantId = randomUUID();
    const email = `owner-${randomUUID()}@school.edu`;
    const h = makeFederationHarness({
      oidc: oidcAsserting(email),
      policyReader: policyReader('school.edu'),
    });
    const providerId = await seedProvider(h, tenantId);
    const reg = await h.auth.register(tenantId, email, PW);
    await h.auth.verifyEmail(reg.verificationToken);
    await startFlow(h, tenantId, providerId);

    let flowId = '';
    try {
      await h.federation.completeOidc(
        tenantId,
        providerId,
        { code: 'c', state: 's' },
        null,
        null,
        'https://app',
      );
    } catch (e) {
      flowId = (e as ProofRequiredError).flowId;
    }
    expect(flowId).not.toBe('');

    // wrong password fails closed — still no link
    await expect(
      h.federation.confirmLinkProof(
        tenantId,
        { flowId, email, password: 'wrongpass9' },
        null,
        null,
      ),
    ).rejects.toThrow();
    expect(await h.fedRepo.listLinks(tenantId, reg.accountId)).toHaveLength(0);

    // a fresh proof flow + correct password binds the link and issues a session
    const flow2 = randomUUID();
    await h.fedRepo.createFlow({
      id: flow2,
      tenantId,
      providerId,
      state: randomUUID(),
      nonce: null,
      pkceVerifier: null,
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await h.fedRepo.setFlowPending(flow2, reg.accountId, 'sub-1');
    const result = await h.federation.confirmLinkProof(
      tenantId,
      { flowId: flow2, email, password: PW },
      null,
      null,
    );
    // A non-MFA member completes proof-of-control → a full session (not a step-up challenge).
    if ('mfaRequired' in result) throw new Error('unexpected MFA challenge');
    expect(result.accessToken.length).toBeGreaterThan(10);
    expect(await h.fedRepo.listLinks(tenantId, reg.accountId)).toHaveLength(1);
  });
});
