import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

const ERASED_BODY = '[erased]';

/**
 * Discussions PII adapter (037, store `discussions`). Exports the threads and posts a person authored
 * and, on erasure, scrubs the free-text title/body they wrote (cleartext PII) while keeping the thread
 * structure intact for other participants.
 */
@Injectable()
export class DiscussionsSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'discussions';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [threads, posts] = await Promise.all([
      db().discussionThread.findMany({ where: { tenantId, authorId: subjectId } }),
      db().discussionPost.findMany({ where: { tenantId, authorId: subjectId } }),
    ]);
    return {
      source: 'discussions',
      data: {
        threads: threads.map((t) => ({
          courseId: t.courseId,
          title: t.title,
          kind: t.kind,
          createdAt: t.createdAt.toISOString(),
        })),
        posts: posts.map((p) => ({
          threadId: p.threadId,
          body: p.body,
          createdAt: p.createdAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await db().discussionThread.updateMany({
      where: { tenantId, authorId: subjectId },
      data: { title: ERASED_BODY },
    });
    await db().discussionPost.updateMany({
      where: { tenantId, authorId: subjectId },
      data: { body: ERASED_BODY },
    });
  }
}
