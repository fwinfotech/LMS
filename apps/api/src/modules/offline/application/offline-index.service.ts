import { Inject, Injectable } from '@nestjs/common';

import type { Principal } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { LessonNotDownloadableError, OfflineIndexForbiddenError } from '../domain/errors';
import type {
  DownloadIndexItem,
  DownloadIndexView,
  OfflineIndexReader,
} from '../domain/offline-index';
import { OFFLINE_INDEX_READER } from '../offline.tokens';

/**
 * Offline download-index use case (050). Read-only composition over 015 (enrolled-only), 012 (published
 * lesson + content blocks), and 013 (signed delivery links). Adds NO new completion or delivery authority
 * (Art. III): the device replays completions into 016 unchanged, and every byte is fetched only under a
 * 013 short-lived signed link.
 */
@Injectable()
export class OfflineIndexService {
  constructor(
    @Inject(OFFLINE_INDEX_READER) private readonly reader: OfflineIndexReader,
    private readonly enrollments: EnrollmentsService,
  ) {}

  /**
   * Build the download index for a lesson the learner is enrolled in and that is published. Refuses a
   * non-enrolled learner (403) and a non-published/foreign lesson or one with no deliverable assets (404).
   * Omits non-deliverable items; collapses to 404 when nothing is deliverable.
   */
  async buildIndex(
    actor: Principal,
    courseId: string,
    lessonId: string,
  ): Promise<DownloadIndexView> {
    const enrolled = await this.enrollments.isEnrolled(actor.tenantId, actor.accountId, courseId);
    if (!enrolled) throw new OfflineIndexForbiddenError();

    const published = await this.reader.isPublishedLesson(actor.tenantId, courseId, lessonId);
    if (!published) throw new LessonNotDownloadableError();

    const assets = await this.reader.deliverableAssets(
      actor.tenantId,
      actor.accountId,
      courseId,
      lessonId,
    );
    if (assets.length === 0) throw new LessonNotDownloadableError();

    const items: DownloadIndexItem[] = assets.map((a) => ({
      itemId: a.blockId,
      assetId: a.assetId,
      kind: a.kind,
      url: a.url,
      expiresAt: a.expiresAt,
      sizeBytes: a.sizeBytes,
    }));
    return { lessonId, courseId, items };
  }
}
