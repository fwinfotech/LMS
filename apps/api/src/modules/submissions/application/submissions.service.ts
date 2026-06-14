import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import { MediaAvailabilityAdapter } from '../../media/infrastructure/default-adapters';
import {
  type AnswerEntry,
  AssessmentClosedError,
  FilesNotReadyError,
  MaxAttemptsReachedError,
  Submission,
  type SubmissionSnapshot,
} from '../domain/submission';
import {
  SUBMISSION_REPOSITORY,
  type SubmissionRepository,
} from '../infrastructure/prisma-submission.repository';

const view = (s: SubmissionSnapshot) => ({
  id: s.id,
  assessmentId: s.assessmentId,
  attemptNumber: s.attemptNumber,
  status: s.status,
  score: s.score,
  maxScore: s.maxScore,
  feedback: s.feedback,
  submittedAt: s.submittedAt.toISOString(),
  fileAssetIds: s.fileAssetIds,
});

/** Submission capture (Art. II). Submit once per attempt, within rules; grade applied only via 019. */
@Injectable()
export class SubmissionsService {
  constructor(
    @Inject(SUBMISSION_REPOSITORY) private readonly repo: SubmissionRepository,
    private readonly assessments: AssessmentsService,
    private readonly media: MediaAvailabilityAdapter,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async submit(
    actor: Principal,
    assessmentId: string,
    input: { answers: AnswerEntry[]; fileAssetIds?: string[] },
  ) {
    // getForLearner enforces published + enrolled, and yields the attempt rules.
    const take = await this.assessments.getForLearner(actor, assessmentId);
    if (take.closed) throw new AssessmentClosedError();

    const fileAssetIds = input.fileAssetIds ?? [];
    if (fileAssetIds.length > 0) {
      const unavailable = await this.media.unavailable(actor.tenantId, fileAssetIds);
      if (unavailable.length > 0) throw new FilesNotReadyError(unavailable); // AV-gated (FR)
    }

    const attempts = await this.repo.countAttempts(actor.tenantId, assessmentId, actor.accountId);
    if (attempts >= take.maxAttempts) throw new MaxAttemptsReachedError();

    const submission = Submission.submit({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      assessmentId,
      courseId: take.courseId,
      learnerId: actor.accountId,
      attemptNumber: attempts + 1,
      answers: input.answers.map((a) => ({ questionId: a.questionId, response: a.response })),
      fileAssetIds,
      occurredAt: this.clock.now(),
    });
    try {
      await this.repo.create(submission);
    } catch {
      throw new MaxAttemptsReachedError(); // lost the unique(attempt) race — treat as no attempt left
    }
    await this.audit.record({
      action: 'submission.received',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'submission',
      resourceId: submission.snapshot().id,
      occurredAt: this.clock.now(),
    });
    return view(submission.snapshot());
  }

  async listMine(actor: Principal, assessmentId: string) {
    return (await this.repo.listByLearner(actor.tenantId, assessmentId, actor.accountId)).map(view);
  }

  /** Grader view — course owner only (authorized via the assessment's course). */
  async listForGrading(actor: Principal, assessmentId: string) {
    await this.assessments.getForAuthor(actor, assessmentId); // throws unless course owner/admin
    return (await this.repo.listByAssessment(actor.tenantId, assessmentId)).map(view);
  }

  // --- consumed by 019 grading (the submission must already exist → no grade before exists) ---

  async rawById(tenantId: string, id: string): Promise<SubmissionSnapshot | null> {
    const s = await this.repo.findById(tenantId, id);
    return s ? s.snapshot() : null;
  }

  async applyGrade(
    tenantId: string,
    id: string,
    grade: { score: number; maxScore: number; feedback: string | null; gradedBy: string },
  ): Promise<SubmissionSnapshot> {
    const submission = await this.repo.findById(tenantId, id);
    if (!submission) throw new NotFoundError('Submission not found'); // cannot grade what does not exist
    submission.recordGrade(grade, this.clock.now());
    await this.repo.save(submission);
    return submission.snapshot();
  }
}
