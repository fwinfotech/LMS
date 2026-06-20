import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import type { ObjectStoragePort } from '../../media/domain/ports';
import { OBJECT_STORAGE } from '../../media/media.tokens';
import type { DownloadableAsset, OfflineIndexReader } from '../domain/offline-index';

const db = () => getClient('primary');

/** 013's signed-link TTL (15 min) — reused unchanged so an expired link forces a fresh index. */
const DOWNLOAD_TTL_S = 15 * 60;

/**
 * Reads 012's published lesson + assetKey-bearing content blocks (tenant-filtered, Art. IV), resolves the
 * referenced 013 MediaAssets, and signs each currently-deliverable (`available`) asset through 013's
 * `ObjectStoragePort` — the same signing infrastructure `MediaService.getDownload` uses — recording the
 * same `media.download_link_issued` audit entry (the signed URL is never logged, Art. V). The
 * enrolled-only + published-only resource-scoped authorization is performed by `OfflineIndexService`
 * before this reader runs; here we only sign assets that are `available` in the learner's own tenant.
 * Non-deliverable assets are silently omitted — the use case collapses an empty result to a 404.
 */
@Injectable()
export class PrismaOfflineIndexReader implements OfflineIndexReader {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async isPublishedLesson(tenantId: string, courseId: string, lessonId: string): Promise<boolean> {
    const count = await db().lesson.count({
      where: { id: lessonId, tenantId, courseId, published: true, deletedAt: null },
    });
    return count > 0;
  }

  async deliverableAssets(
    tenantId: string,
    learnerId: string,
    _courseId: string,
    lessonId: string,
  ): Promise<DownloadableAsset[]> {
    // assetKey-bearing content blocks (video/file) of this published lesson, tenant-scoped (Art. IV).
    const blocks = await db().contentBlock.findMany({
      where: { tenantId, lessonId, assetKey: { not: null } },
      select: { id: true, kind: true, assetKey: true, position: true },
      orderBy: { position: 'asc' },
    });
    if (blocks.length === 0) return [];

    const out: DownloadableAsset[] = [];
    for (const b of blocks) {
      const assetId = b.assetKey;
      if (assetId === null) continue;
      // The asset must be deliverable (available) in the learner's own tenant (Art. IV/V).
      const asset = await db().mediaAsset.findFirst({
        where: { id: assetId, tenantId, state: 'available' },
        select: { sizeBytes: true, storageKey: true },
      });
      if (asset === null) continue; // not deliverable → omit
      const signed = await this.storage.signDownload(asset.storageKey, DOWNLOAD_TTL_S);
      await this.audit.record({
        action: 'media.download_link_issued',
        tenantId,
        actorId: learnerId,
        resource: 'media',
        resourceId: assetId,
        occurredAt: this.clock.now(),
      });
      out.push({
        blockId: b.id,
        assetId,
        kind: b.kind,
        sizeBytes: asset.sizeBytes,
        url: signed.url,
        expiresAt: signed.expiresAt,
      });
    }
    return out;
  }
}
