import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { MediaService } from '../../media/application/media.service';
import { ProgressService } from '../../progress/application/progress.service';
import type {
  CompletionWriteBackPort,
  EnrollmentCheckPort,
  GradebookItemPort,
  GradeWriteBackPort,
  LessonBlockPort,
  PackageStoragePort,
  PackageUpload,
} from '../domain/ports';
import type { ScaledScore } from '../domain/scaled-score';

const db = (): ReturnType<typeof getClient> => getClient('primary');

type Scope = { accountId: string; tenantId: string; role: string };
const principal = (s: Scope): { accountId: string; tenantId: string; role: 'super_admin' } => ({
  accountId: s.accountId,
  tenantId: s.tenantId,
  // the role flows from the authenticated principal; cast narrows for the MediaService Principal type
  role: s.role as 'super_admin',
});

/** Wraps 013 `MediaService` for package bytes (register upload, availability, signed delivery). */
@Injectable()
export class PackageStorageAdapter implements PackageStoragePort {
  constructor(private readonly media: MediaService) {}

  async registerUpload(
    actor: Scope,
    input: { filename: string; contentType: string; sizeBytes: number; intentKey?: string },
  ): Promise<PackageUpload> {
    const view = await this.media.register(principal(actor), {
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      ...(input.intentKey !== undefined ? { intentKey: input.intentKey } : {}),
    });
    return { assetId: view.assetId, uploadUrl: view.uploadUrl, fields: view.fields };
  }

  async isAvailable(actor: Scope, assetId: string): Promise<boolean> {
    const view = await this.media.get(principal(actor), assetId);
    return view.state === 'available';
  }

  async signDeliveryBase(actor: Scope, assetId: string): Promise<string> {
    const signed = await this.media.getDownload(principal(actor), assetId);
    return signed.url;
  }
}

/** Routes completion through 016 `ProgressService.recordCompletion` — the single completion path. */
@Injectable()
export class CompletionWriteBackAdapter implements CompletionWriteBackPort {
  constructor(private readonly progress: ProgressService) {}

  async recordCompletion(actor: Scope, courseId: string, lessonId: string): Promise<void> {
    await this.progress.recordCompletion(
      { accountId: actor.accountId, tenantId: actor.tenantId, role: 'learner' },
      courseId,
      lessonId,
    );
  }
}

/**
 * Writes a finalized grade for the bound item via the 003 outbox `ScoreReturned` event (consumed by the
 * gradebook/analytics path), idempotent on (tenant, attempt, item) at the ScoreLine layer (D6). The
 * ScoreLine row is the source of truth; this emits the durable downstream signal.
 */
@Injectable()
export class GradeWriteBackAdapter implements GradeWriteBackPort {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async writeBack(input: {
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    learnerId: string;
    score: ScaledScore;
  }): Promise<void> {
    await db().$transaction(async (tx) => {
      await appendToOutbox(
        tx,
        {
          name: 'ScoreReturned',
          occurredAt: this.clock.now(),
          tenantId: input.tenantId,
          payload: {
            attemptId: input.attemptId,
            gradebookItemId: input.gradebookItemId,
            learnerId: input.learnerId,
            scoreScaled: input.score.value,
          },
        },
        {
          aggregateType: 'ScoreLine',
          aggregateId: input.attemptId,
          tenantId: input.tenantId,
        },
      );
    });
  }
}

/** Auto-creates / looks up the 017 gradebook item (an Assessment) for a gradable activity (D11). */
@Injectable()
export class GradebookItemAdapter implements GradebookItemPort {
  constructor(@Inject(ID_GENERATOR) private readonly ids: IdGenerator) {}

  async createItem(input: {
    tenantId: string;
    courseId: string;
    ownerId: string;
    title: string;
  }): Promise<string> {
    const id = this.ids.uuid();
    await db().assessment.create({
      data: {
        id,
        tenantId: input.tenantId,
        courseId: input.courseId,
        title: input.title,
        published: true,
      },
    });
    return id;
  }

  async exists(tenantId: string, gradebookItemId: string): Promise<boolean> {
    const r = await db().assessment.findFirst({
      where: { id: gradebookItemId, tenantId, deletedAt: null },
    });
    return r !== null;
  }
}

/** Wraps 015 `EnrollmentsService.isEnrolled`. */
@Injectable()
export class EnrollmentCheckAdapter implements EnrollmentCheckPort {
  constructor(private readonly enrollments: EnrollmentsService) {}

  isEnrolled(tenantId: string, learnerId: string, courseId: string): Promise<boolean> {
    return this.enrollments.isEnrolled(tenantId, learnerId, courseId);
  }
}

/** Appends a `scorm`/`lti` content block to a lesson, referencing the package/placement id. */
@Injectable()
export class LessonBlockAdapter implements LessonBlockPort {
  constructor(@Inject(ID_GENERATOR) private readonly ids: IdGenerator) {}

  async appendBlock(input: {
    tenantId: string;
    lessonId: string;
    kind: 'scorm' | 'lti';
    referenceId: string;
  }): Promise<void> {
    const max = await db().contentBlock.findFirst({
      where: { tenantId: input.tenantId, lessonId: input.lessonId },
      orderBy: { position: 'desc' },
    });
    await db().contentBlock.create({
      data: {
        id: this.ids.uuid(),
        tenantId: input.tenantId,
        lessonId: input.lessonId,
        position: (max?.position ?? -1) + 1,
        kind: input.kind,
        assetKey: input.referenceId,
      },
    });
  }
}
