import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import { MediaAsset, type MediaSnapshot, type MediaState } from '../domain/media-asset';
import type { MediaAssetRepository } from '../domain/ports';

const db = () => getClient('primary');

const rowOf = (s: MediaSnapshot) => ({
  tenantId: s.tenantId,
  ownerId: s.ownerId,
  intentKey: s.intentKey,
  filename: s.filename,
  declaredType: s.declaredType,
  actualType: s.actualType,
  sizeBytes: s.sizeBytes,
  storageKey: s.storageKey,
  state: s.state,
  scanResult: s.scanResult,
});

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  ownerId: string;
  intentKey: string | null;
  filename: string;
  declaredType: string;
  actualType: string | null;
  sizeBytes: number;
  storageKey: string;
  state: string;
  scanResult: string | null;
}): MediaSnapshot => ({ ...r, state: r.state as MediaState });

@Injectable()
export class PrismaMediaAssetRepository implements MediaAssetRepository {
  async create(asset: MediaAsset): Promise<void> {
    const s = asset.snapshot();
    await db().$transaction(async (tx) => {
      await tx.mediaAsset.create({ data: { id: s.id, ...rowOf(s) } });
      for (const ev of asset.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'MediaAsset',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(asset: MediaAsset): Promise<void> {
    const s = asset.snapshot();
    await db().$transaction(async (tx) => {
      await tx.mediaAsset.updateMany({ where: { id: s.id, tenantId: s.tenantId }, data: rowOf(s) });
      for (const ev of asset.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'MediaAsset',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<MediaAsset | null> {
    const r = await db().mediaAsset.findFirst({ where: { id, tenantId } });
    return r ? MediaAsset.rehydrate(toSnapshot(r)) : null;
  }

  async findByIntent(tenantId: string, intentKey: string): Promise<MediaSnapshot | null> {
    const r = await db().mediaAsset.findFirst({ where: { tenantId, intentKey } });
    return r ? toSnapshot(r) : null;
  }
}
