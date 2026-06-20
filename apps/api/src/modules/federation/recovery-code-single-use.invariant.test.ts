import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { RecoveryCodeSet } from './domain/recovery-code-set';
import { PrismaMfaRepository } from './infrastructure/prisma-mfa.repository';
import { RecoveryCodeHasherAdapter } from './infrastructure/recovery-code-hasher.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const hasher = new RecoveryCodeHasherAdapter({
  federationSecretBoxKey: 'invariant-test-secret-box-key-0123456789',
} as unknown as AppConfigService);
const hashOf = (code: string): string => hasher.hash(code);

const now = new Date('2026-06-20T12:00:00Z');
const ev = (name: string, tenantId: string, accountId: string) => ({
  name,
  tenantId,
  payload: { accountId },
  occurredAt: now,
});

/**
 * INV-5 RECOVERY-CODE-SINGLE-USE (040 FR-010, SC-004): a consumed recovery code never succeeds again, and
 * regeneration invalidates ALL prior-generation codes. Even concurrent claims of the same code can succeed
 * at most once.
 */
describe.skipIf(!hasTestDb)('INV: RECOVERY-CODE-SINGLE-USE', () => {
  const db = createTestClient();
  const repo = new PrismaMfaRepository();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a code consumed once can never be claimed again', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const set = RecoveryCodeSet.generate(randomUUID(), 5);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set.generationId,
      hashes: set.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    const code = set.raw()[0]!;
    const hash = hashOf(code);
    expect(
      await repo.claimRecoveryCode(
        tenantId,
        accountId,
        hash,
        now,
        ev('RecoveryCodeUsed', tenantId, accountId),
      ),
    ).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      expect(
        await repo.claimRecoveryCode(
          tenantId,
          accountId,
          hash,
          now,
          ev('RecoveryCodeUsed', tenantId, accountId),
        ),
      ).toBe(false);
    }
  });

  it('concurrent claims of the same code succeed at most once', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const set = RecoveryCodeSet.generate(randomUUID(), 5);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set.generationId,
      hashes: set.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    const hash = hashOf(set.raw()[1]!);
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        repo.claimRecoveryCode(
          tenantId,
          accountId,
          hash,
          now,
          ev('RecoveryCodeUsed', tenantId, accountId),
        ),
      ),
    );
    expect(results.filter((r) => r === true)).toHaveLength(1);
  });

  it('regeneration invalidates every prior-generation code', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const gen1 = RecoveryCodeSet.generate(randomUUID(), 4);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: gen1.generationId,
      hashes: gen1.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    const gen2 = RecoveryCodeSet.generate(randomUUID(), 4);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: gen2.generationId,
      hashes: gen2.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    for (const code of gen1.raw()) {
      expect(
        await repo.claimRecoveryCode(
          tenantId,
          accountId,
          hashOf(code),
          now,
          ev('RecoveryCodeUsed', tenantId, accountId),
        ),
      ).toBe(false);
    }
    expect(await repo.remainingRecoveryCodes(tenantId, accountId)).toBe(4);
  });
});
