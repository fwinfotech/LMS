import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { IdentityProviderConfig } from './domain/identity-provider-config';
import { RecoveryCodeSet } from './domain/recovery-code-set';
import { PrismaFederationRepository } from './infrastructure/prisma-federation.repository';
import { PrismaMfaRepository } from './infrastructure/prisma-mfa.repository';
import { RecoveryCodeHasherAdapter } from './infrastructure/recovery-code-hasher.adapter';
import { SecretBoxAdapter } from './infrastructure/secret-box.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');
const config = {
  federationSecretBoxKey: 'no-secret-exposure-test-key-0123456789',
} as unknown as AppConfigService;

/**
 * INV-6 NO-SECRET-EXPOSURE (040 FR-017, SC-007): OIDC/SAML client secrets and TOTP seeds are stored ONLY
 * in protected (sealed) form, recovery codes ONLY as hashes, and the admin provider-list shape carries no
 * secret material — secrets never survive in cleartext at rest and are never reflected back.
 */
describe.skipIf(!hasTestDb)('INV: NO-SECRET-EXPOSURE', () => {
  const db = createTestClient();
  const fed = new PrismaFederationRepository();
  const mfa = new PrismaMfaRepository();
  const box = new SecretBoxAdapter(config);
  const recoveryHasher = new RecoveryCodeHasherAdapter(config);

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('the IdP client secret is stored only as sealed ciphertext, never plaintext', async () => {
    const tenantId = randomUUID();
    const clientSecret = `super-secret-${randomUUID()}`;
    const provider = IdentityProviderConfig.configure({
      id: randomUUID(),
      tenantId,
      kind: 'oidc',
      displayName: 'Acme',
      configCiphertext: box.seal(
        JSON.stringify({ issuer: 'https://idp', clientId: 'c', clientSecret, scopes: ['openid'] }),
      ),
      occurredAt: now,
    });
    await fed.createProvider(provider);

    const raw = await db.identityProviderConfig.findFirstOrThrow({ where: { id: provider.id } });
    const stored = Buffer.from(raw.configCiphertext).toString('utf8');
    expect(stored).not.toContain(clientSecret); // not plaintext at rest
    // but the platform can recover it via the SecretBox (round-trip)
    expect(box.open(Buffer.from(raw.configCiphertext))).toContain(clientSecret);

    // the admin list shape carries no secret/ciphertext field
    const list = await fed.listProviders(tenantId);
    expect(JSON.stringify(list)).not.toContain(clientSecret);
    expect(Object.keys(list[0]!)).not.toContain('configCiphertext');
  });

  it('the TOTP seed is stored only as sealed ciphertext, never plaintext', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const seed = `JBSWY3DPEHPK3PXP-${randomUUID()}`;
    await mfa.createPending({
      id: randomUUID(),
      tenantId,
      accountId,
      secretCiphertext: box.seal(seed),
      createdAt: now,
    });
    const raw = await db.mfaEnrollment.findFirstOrThrow({ where: { tenantId, accountId } });
    expect(Buffer.from(raw.secretCiphertext).toString('utf8')).not.toContain(seed);
    expect(box.open(Buffer.from(raw.secretCiphertext))).toBe(seed);
  });

  it('recovery codes are stored only as hashes, never the raw codes', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const set = RecoveryCodeSet.generate(randomUUID(), 5);
    await mfa.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set.generationId,
      hashes: set.raw().map((c) => recoveryHasher.hash(c)),
      event: {
        name: 'RecoveryCodesRegenerated',
        tenantId,
        payload: { accountId },
        occurredAt: now,
      },
    });
    const rows = await db.recoveryCode.findMany({ where: { tenantId, accountId } });
    const storedHashes = rows.map((r) => r.codeHash);
    for (const raw of set.raw()) {
      expect(storedHashes).not.toContain(raw); // raw never stored
      expect(storedHashes).toContain(recoveryHasher.hash(raw)); // only the keyed hash
    }
  });
});
