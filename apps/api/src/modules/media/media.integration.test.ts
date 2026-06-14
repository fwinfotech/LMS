import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { MediaService } from './application/media.service';
import { MediaNotDeliverableError, MediaNotFoundError } from './domain/errors';
import type { ContentTypeVerifierPort, MalwareScanPort } from './domain/ports';
import {
  CleanMalwareScan,
  LocalObjectStorage,
  MediaAvailabilityAdapter,
  TrustingContentVerifier,
} from './infrastructure/default-adapters';
import { PrismaMediaAssetRepository } from './infrastructure/prisma-media.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const repo = new PrismaMediaAssetRepository();
const make = (
  verifier: ContentTypeVerifierPort = new TrustingContentVerifier(),
  scanner: MalwareScanPort = new CleanMalwareScan(),
) => new MediaService(repo, new LocalObjectStorage(), verifier, scanner, policy, ids, clock, audit);
const media = make();
const owner = (tenantId: string, accountId = randomUUID()): Principal => ({
  accountId,
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('media (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('registers an upload (pending) and is idempotent on intentKey (FR-001/010)', async () => {
    const me = owner(randomUUID());
    const a = await media.register(me, {
      filename: 'v.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
      intentKey: 'k1',
    });
    expect(a.state).toBe('pending');
    expect(a.uploadUrl).toContain('storage.local');
    const again = await media.register(me, {
      filename: 'v.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
      intentKey: 'k1',
    });
    expect(again.assetId).toBe(a.assetId); // no duplicate asset
  });

  it('rejects disallowed types and oversize uploads (FR-004)', async () => {
    const me = owner(randomUUID());
    await expect(
      media.register(me, {
        filename: 'x.exe',
        contentType: 'application/x-msdownload',
        sizeBytes: 10,
      }),
    ).rejects.toThrow();
    await expect(
      media.register(me, { filename: 'big.png', contentType: 'image/png', sizeBytes: 999_999_999 }),
    ).rejects.toThrow();
  });

  it('becomes available after a clean type-matching scan, then yields a delivery link (FR-005/007/008)', async () => {
    const me = owner(randomUUID());
    const a = await media.register(me, {
      filename: 'p.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2000,
    });
    await expect(media.getDownload(me, a.assetId)).rejects.toBeInstanceOf(MediaNotDeliverableError); // pending

    const completed = await media.complete(me, a.assetId);
    expect(completed.state).toBe('available');
    const link = await media.getDownload(me, a.assetId);
    expect(link.url).toContain('cdn.local');
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('quarantines a content-type mismatch and an infected file; never delivers them (FR-003/006)', async () => {
    const me = owner(randomUUID());
    const mismatch = await make({ verify: async () => 'application/pdf' }).register(me, {
      filename: 'fake.png',
      contentType: 'image/png',
      sizeBytes: 1000,
    });
    const mResult = await make({ verify: async () => 'application/pdf' }).complete(
      me,
      mismatch.assetId,
    );
    expect(mResult.state).toBe('quarantined');
    await expect(media.getDownload(me, mismatch.assetId)).rejects.toBeInstanceOf(
      MediaNotDeliverableError,
    );

    const infected = await media.register(me, {
      filename: 'v.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
    });
    await make(new TrustingContentVerifier(), { scan: async () => 'infected' }).complete(
      me,
      infected.assetId,
    );
    await expect(media.getDownload(me, infected.assetId)).rejects.toBeInstanceOf(
      MediaNotDeliverableError,
    );
  });

  it('refuses cross-tenant access (FR-009)', async () => {
    const a = await media.register(owner('11111111-1111-1111-1111-111111111111'), {
      filename: 'p.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    });
    await expect(media.get(owner(randomUUID()), a.assetId)).rejects.toBeInstanceOf(
      MediaNotFoundError,
    );
  });

  it('MediaAvailabilityAdapter reports an asset unavailable until it is available (012 integration)', async () => {
    const me = owner(randomUUID());
    const a = await media.register(me, {
      filename: 'p.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    });
    const adapter = new MediaAvailabilityAdapter();
    expect(await adapter.unavailable(me.tenantId, [a.assetId])).toEqual([a.assetId]);
    await media.complete(me, a.assetId);
    expect(await adapter.unavailable(me.tenantId, [a.assetId])).toEqual([]);
  });
});
