import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { IdentityProviderConfig } from './domain/identity-provider-config';
import { PrismaFederationRepository } from './infrastructure/prisma-federation.repository';
import { PrismaMfaRepository } from './infrastructure/prisma-mfa.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');

/**
 * INV-1 NO-CROSS-TENANT-FEDERATION (040 SC-006, Art. IV): a provider config, a federated identity link,
 * and an MFA enrollment are NEVER reachable from another tenant. A sign-in/lookup under a different tenant
 * resolves nothing — there is no cross-tenant path.
 */
describe.skipIf(!hasTestDb)('INV: NO-CROSS-TENANT-FEDERATION', () => {
  const db = createTestClient();
  const fed = new PrismaFederationRepository();
  const mfa = new PrismaMfaRepository();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a provider is invisible and unusable from another tenant', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const provider = IdentityProviderConfig.configure({
      id: randomUUID(),
      tenantId: t1,
      kind: 'oidc',
      displayName: 'Acme',
      configCiphertext: Buffer.from('sealed'),
      occurredAt: now,
    });
    provider.enable(now);
    await fed.createProvider(provider);

    expect(await fed.findProvider(t2, provider.id)).toBeNull();
    expect(await fed.listProviders(t2)).toHaveLength(0);
    // visible within its own tenant
    expect(await fed.findProvider(t1, provider.id)).not.toBeNull();
  });

  it('a federated link never resolves under another tenant', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const providerId = randomUUID();
    const subject = 'sub-shared';
    await fed.createLink({
      id: randomUUID(),
      tenantId: t1,
      accountId: randomUUID(),
      providerId,
      externalSubject: subject,
      linkedAt: now,
      event: { name: 'IdentityLinked', tenantId: t1, payload: {}, occurredAt: now },
    });
    expect(await fed.findLink(t2, providerId, subject)).toBeNull();
    expect(await fed.findLink(t1, providerId, subject)).not.toBeNull();
  });

  it('an MFA enrollment never resolves under another tenant', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const accountId = randomUUID();
    await mfa.createPending({
      id: randomUUID(),
      tenantId: t1,
      accountId,
      secretCiphertext: Buffer.from('seed'),
      createdAt: now,
    });
    expect(await mfa.findEnrollment(t2, accountId)).toBeNull();
    expect(await mfa.findEnrollment(t1, accountId)).not.toBeNull();
  });
});
