import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import { SubmissionsService } from '../../submissions/application/submissions.service';
import { gradeAnswers, totalPoints } from '../domain/grade';

const gradeView = (s: {
  id: string;
  score: number | null;
  maxScore: number | null;
  status: string;
  feedback: string | null;
}) => ({
  submissionId: s.id,
  score: s.score,
  maxScore: s.maxScore,
  status: s.status,
  feedback: s.feedback,
});

/** Grading (Art. II/VII/XII). Auto + manual; a grade can only be recorded on an existing submission. */
@Injectable()
export class GradingService {
  constructor(
    private readonly submissions: SubmissionsService,
    private readonly assessments: AssessmentsService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** Auto-grade objective questions. Idempotent — re-running (a "retry") simply re-grades. */
  async autoGrade(actor: Principal, submissionId: string) {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new NotFoundError('Submission not found');
    const assessment = await this.assessments.getForAuthor(actor, submission.assessmentId); // owner authz + answers
    const { score, maxScore } = gradeAnswers(assessment.questions, submission.answers);
    const graded = await this.submissions.applyGrade(actor.tenantId, submissionId, {
      score,
      maxScore,
      feedback: null,
      gradedBy: actor.accountId,
    });
    await this.record(actor, submissionId, score, maxScore);
    return gradeView(graded);
  }

  /** Manual grade (rubric/finalize). maxScore defaults to the assessment's total points. */
  async manualGrade(
    actor: Principal,
    submissionId: string,
    input: { score: number; maxScore?: number; feedback?: string },
  ) {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new NotFoundError('Submission not found');
    const assessment = await this.assessments.getForAuthor(actor, submission.assessmentId); // owner authz
    const maxScore = input.maxScore ?? totalPoints(assessment.questions);
    const graded = await this.submissions.applyGrade(actor.tenantId, submissionId, {
      score: input.score,
      maxScore,
      feedback: input.feedback ?? null,
      gradedBy: actor.accountId,
    });
    await this.record(actor, submissionId, input.score, maxScore);
    return gradeView(graded);
  }

  private async record(
    actor: Principal,
    submissionId: string,
    score: number,
    maxScore: number,
  ): Promise<void> {
    await this.audit.record({
      action: 'grade.finalized',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'submission',
      resourceId: submissionId,
      metadata: { score, maxScore },
      occurredAt: this.clock.now(),
    });
  }
}
