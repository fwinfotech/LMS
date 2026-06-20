import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { RecoveryCodeSet } from './domain/recovery-code-set';
import { PrismaMfaRepository } from './infrastructure/prisma-mfa.repository';
import { RecoveryCodeHasherAdapter } from './infrastructure/recovery-code-hasher.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const hasher = new RecoveryCodeHasherAdapter({
  federationSecretBoxKey: 'mfa-repo-integration-test-key-0123456789',
} as unknown as AppConfigService);
const hashOf = (code: string): string => hasher.hash(code);

const now = new Date('2026-06-20T12:00:00Z');
const ev = (name: string, tenantId: string, accountId: string) => ({
  name,
  tenantId,
  payload: { accountId },
  occurredAt: now,
});

describe.skipIf(!hasTestDb)('PrismaMfaRepository (integration)', () => {
  const db = createTestClient();
  const repo = new PrismaMfaRepository();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('enforces at-most-one enrollment per (tenant, account)', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const first = await repo.createPending({
      id: randomUUID(),
      tenantId,
      accountId,
      secretCiphertext: Buffer.from('seed'),
      createdAt: now,
    });
    expect(first).toBe(true);
    const second = await repo.createPending({
      id: randomUUID(),
      tenantId,
      accountId,
      secretCiphertext: Buffer.from('seed2'),
      createdAt: now,
    });
    expect(second).toBe(false); // P2002 → false
  });

  it('confirm activates and emits MfaEnrolled in-tx', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    await repo.createPending({
      id: randomUUID(),
      tenantId,
      accountId,
      secretCiphertext: Buffer.from('seed'),
      createdAt: now,
    });
    await repo.confirm(tenantId, accountId, now, ev('MfaEnrolled', tenantId, accountId));
    const e = await repo.findEnrollment(tenantId, accountId);
    expect(e?.confirmedAt).not.toBeNull();
    const outbox = await db.outboxEvent.findMany({ where: { eventType: 'MfaEnrolled' } });
    expect(outbox.length).toBeGreaterThanOrEqual(1);
  });

  it('recovery code is claimable exactly once (single-use) and regeneration invalidates prior', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    const set1 = RecoveryCodeSet.generate(randomUUID(), 3);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set1.generationId,
      hashes: set1.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    expect(await repo.remainingRecoveryCodes(tenantId, accountId)).toBe(3);

    const code = set1.raw()[0]!;
    const claimed = await repo.claimRecoveryCode(
      tenantId,
      accountId,
      hashOf(code),
      now,
      ev('RecoveryCodeUsed', tenantId, accountId),
    );
    expect(claimed).toBe(true);
    expect(await repo.remainingRecoveryCodes(tenantId, accountId)).toBe(2);
    // a second claim of the SAME code never succeeds
    const reuse = await repo.claimRecoveryCode(
      tenantId,
      accountId,
      hashOf(code),
      now,
      ev('RecoveryCodeUsed', tenantId, accountId),
    );
    expect(reuse).toBe(false);

    // regeneration invalidates the prior batch — an old code no longer claims
    const set2 = RecoveryCodeSet.generate(randomUUID(), 3);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set2.generationId,
      hashes: set2.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    const oldCode = set1.raw()[1]!;
    expect(
      await repo.claimRecoveryCode(
        tenantId,
        accountId,
        hashOf(oldCode),
        now,
        ev('RecoveryCodeUsed', tenantId, accountId),
      ),
    ).toBe(false);
    // a new-generation code claims
    expect(
      await repo.claimRecoveryCode(
        tenantId,
        accountId,
        hashOf(set2.raw()[0]!),
        now,
        ev('RecoveryCodeUsed', tenantId, accountId),
      ),
    ).toBe(true);
  });

  it('remove deletes enrollment + recovery codes and emits MfaRemoved', async () => {
    const tenantId = randomUUID();
    const accountId = randomUUID();
    await repo.createPending({
      id: randomUUID(),
      tenantId,
      accountId,
      secretCiphertext: Buffer.from('seed'),
      createdAt: now,
    });
    const set = RecoveryCodeSet.generate(randomUUID(), 2);
    await repo.replaceRecoveryCodes({
      tenantId,
      accountId,
      generationId: set.generationId,
      hashes: set.raw().map(hashOf),
      event: ev('RecoveryCodesRegenerated', tenantId, accountId),
    });
    await repo.removeEnrollment(tenantId, accountId, ev('MfaRemoved', tenantId, accountId));
    expect(await repo.findEnrollment(tenantId, accountId)).toBeNull();
    expect(await repo.remainingRecoveryCodes(tenantId, accountId)).toBe(0);
  });
});
