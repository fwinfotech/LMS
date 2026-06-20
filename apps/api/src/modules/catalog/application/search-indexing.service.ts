import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { INDEX_UPDATE_REPOSITORY } from '../catalog.tokens';
import type { IndexOp, IndexUpdateRepository } from '../domain/ports';

/** A course-change signal consumed from the 003 outbox, mapped to exactly one index update. */
export interface CourseChangeSignal {
  tenantId: string;
  courseId: string;
  /** The kind of source event (drives op derivation). */
  kind: 'published' | 'unpublished' | 'reviewed' | 'edited' | 'removed';
  /** The originating outbox/event id — part of the dedupe key so a redelivery collapses to one row. */
  sourceEventId: string;
}

/**
 * 047 — the single-owner outbox-subscriber use case (Art. VII/XIV). On a consumed course/rating change it
 * derives the op (`upsert` for publish/edit/review, `remove` for unpublish/remove) and persists ONE
 * `SearchIndexUpdate` idempotently via the ledger (dedupeKey = courseId:op:sourceEventId). It performs NO
 * engine call — indexing stays off the request path; the `search-indexer` worker drains the ledger later.
 * Clock + IdGenerator are injected for deterministic, testable behavior.
 */
@Injectable()
export class SearchIndexingService {
  constructor(
    @Inject(INDEX_UPDATE_REPOSITORY) private readonly ledger: IndexUpdateRepository,
    @Inject('CLOCK') private readonly clock: Clock,
    @Inject('ID_GENERATOR') private readonly ids: IdGenerator,
  ) {}

  private opFor(kind: CourseChangeSignal['kind']): IndexOp {
    return kind === 'unpublished' || kind === 'removed' ? 'remove' : 'upsert';
  }

  async recordChange(signal: CourseChangeSignal): Promise<void> {
    const op = this.opFor(signal.kind);
    const dedupeKey = `${signal.courseId}:${op}:${signal.sourceEventId}`;
    await this.ledger.enqueue({
      id: this.ids.uuid(),
      tenantId: signal.tenantId,
      courseId: signal.courseId,
      op,
      dedupeKey,
      now: this.clock.now(),
    });
  }
}
