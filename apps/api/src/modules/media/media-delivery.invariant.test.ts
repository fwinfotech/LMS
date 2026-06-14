import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { MediaService } from './application/media.service';
import { MediaNotDeliverableError, MediaNotFoundError, MediaNotOwnerError } from './domain/errors';
import {
  CleanMalwareScan,
  LocalObjectStorage,
  TrustingContentVerifier,
} from './infrastructure/default-adapters';
import { PrismaMediaAssetRepository } from './infrastructure/prisma-media.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const media = new MediaService(
  new PrismaMediaAssetRepository(),
  new LocalObjectStorage(),
  new TrustingContentVerifier(),
  new CleanMalwareScan(),
  new PolicyService(),
  ids,
  clock,
  { record: async () => {} } as AuditRecordPort,
);
const owner = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('media safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('NO DELIVERY BEFORE AVAILABLE: a pending/quarantined asset never yields a delivery link', async () => {
    const me = owner(randomUUID());
    const a = await media.register(me, {
      filename: 'p.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    });
    await expect(media.getDownload(me, a.assetId)).rejects.toBeInstanceOf(MediaNotDeliverableError);
    const row = await db.mediaAsset.findFirst({ where: { id: a.assetId } });
    expect(row?.state).toBe('pending');
  });

  it('assets are invisible across organizations and to non-owners (Art. IV/V)', async () => {
    const tenantA = randomUUID();
    const me = owner(tenantA);
    const a = await media.register(me, {
      filename: 'p.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    });

    await expect(media.get(owner(randomUUID()), a.assetId)).rejects.toBeInstanceOf(
      MediaNotFoundError,
    );
    const sameTenantStranger: Principal = {
      accountId: randomUUID(),
      tenantId: tenantA,
      role: 'instructor',
    };
    await expect(media.get(sameTenantStranger, a.assetId)).rejects.toBeInstanceOf(
      MediaNotOwnerError,
    );
  });
});
