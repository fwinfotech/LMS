import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AssessmentsService } from '../../assessments/application/assessments.service';
import type { Principal } from '../../auth/application/policy.service';
import type { IntegrityGatePort } from '../../integrity/domain/ports';
import { INTEGRITY_GATE } from '../../integrity/integrity.tokens';
import { RubricsService } from '../../rubrics/application/rubrics.service';
import type { RubricAssessmentRepository } from '../../rubrics/domain/ports';
import { assertCompleteSelections, scoreRubric } from '../../rubrics/domain/score-rubric';
import { RUBRIC_ASSESSMENT_REPOSITORY } from '../../rubrics/rubrics.tokens';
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
    private readonly rubrics: RubricsService,
    @Inject(RUBRIC_ASSESSMENT_REPOSITORY)
    private readonly rubricGrades: RubricAssessmentRepository,
    @Inject(ID_GENERATOR) private readonly idGen: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    // 045: the fail-closed integrity gate (dependency inverted, Art. XII/XIV). Optional so grading boots
    // even where the integrity module is not wired (e.g. unit tests); production binds it.
    @Optional() @Inject(INTEGRITY_GATE) private readonly integrityGate?: IntegrityGatePort,
  ) {}

  private ids(): string {
    return this.idGen.uuid();
  }

  /**
   * Auto-grade objective questions. Idempotent — re-running (a "retry") simply re-grades.
   * 044: scores via per-kind PARTIAL CREDIT with the assessment's negative-marking opt-in (off by default).
   */
  async autoGrade(actor: Principal, submissionId: string) {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new NotFoundError('Submission not found');
    // owner authz + the scoring flags (negativeMarking) live on the assessment snapshot
    const assessment = await this.assessments.getSnapshotForAuthor(actor, submission.assessmentId);
    // 045 FR-009/014: fail-closed integrity gate. A held report (or, under fail-closed, an incomplete
    // check) refuses the AUTOMATIC grade until a grader acknowledges. manualGrade below is NOT gated —
    // the grader's manual review IS the human review that clears the hold.
    if (this.integrityGate) await this.integrityGate.assertGradable(actor.tenantId, submissionId);
    const raw = gradeAnswers(assessment.questions, submission.answers, {
      negativeMarking: assessment.negativeMarking,
    });
    // The submission grade is stored as an integer; partial-credit fractions round deterministically so
    // an idempotent re-grade stays exactly equal (FR-016 / SC-007).
    const score = Math.round(raw.score);
    const maxScore = Math.round(raw.maxScore);
    const graded = await this.submissions.applyGrade(actor.tenantId, submissionId, {
      score,
      maxScore,
      feedback: null,
      gradedBy: actor.accountId,
    });
    await this.record(actor, submissionId, score, maxScore);
    return gradeView(graded);
  }

  /**
   * 044 rubric grade (FR-013/016, INV-5/6/9). Selecting one level per criterion computes a weighted score
   * (`scoreRubric`) written to the submission via `applyGrade`; idempotent on (submission, rubric) — a
   * re-grade overwrites the criterion scores and the submission grade, never appends.
   */
  async rubricGrade(
    actor: Principal,
    submissionId: string,
    input: {
      rubricId: string;
      selections: ReadonlyArray<{ criterionId: string; levelId: string; comment?: string }>;
    },
  ) {
    const submission = await this.submissions.rawById(actor.tenantId, submissionId);
    if (!submission) throw new NotFoundError('Submission not found'); // INV-9: no grade before submission
    await this.assessments.getForAuthor(actor, submission.assessmentId); // owner authz (403 if not owner)
    const rubric = await this.rubrics.getData(actor.tenantId, input.rubricId);
    if (!rubric) throw new NotFoundError('Rubric not found');

    const selections = input.selections.map((s) => ({
      criterionId: s.criterionId,
      levelId: s.levelId,
    }));
    assertCompleteSelections(rubric, selections); // 409 incomplete / 422 level mismatch
    const { score, maxScore } = scoreRubric(rubric, selections);

    const result = await this.rubricGrades.finalize({
      id: this.ids(),
      tenantId: actor.tenantId,
      submissionId,
      rubricId: input.rubricId,
      gradedBy: actor.accountId,
      selections: input.selections.map((s) => ({
        criterionId: s.criterionId,
        levelId: s.levelId,
        comment: s.comment ?? null,
      })),
      score,
      maxScore,
      feedback: null,
      now: this.clock.now(),
    });
    await this.audit.record({
      action: 'rubric.finalized',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'submission',
      resourceId: submissionId,
      metadata: { score, maxScore, rubricId: input.rubricId },
      occurredAt: this.clock.now(),
    });
    return result;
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
