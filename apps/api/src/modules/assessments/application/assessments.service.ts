import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ENTITLEMENT } from '../../auth/auth.tokens';
import type { EntitlementPort } from '../../auth/domain/ports';
import { CoursesService } from '../../courses/application/courses.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { Assessment, type AssessmentSnapshot, type AttemptRules } from '../domain/assessment';
import type { AssessmentRepository } from '../domain/ports';
import type { QuestionContent, QuestionInput } from '../domain/question';

export const ASSESSMENT_REPOSITORY = Symbol('ASSESSMENT_REPOSITORY');

const authorView = (s: AssessmentSnapshot) => ({
  id: s.id,
  courseId: s.courseId,
  title: s.title,
  dueAt: s.dueAt?.toISOString() ?? null,
  timeLimitMinutes: s.timeLimitMinutes,
  maxAttempts: s.maxAttempts,
  shuffle: s.shuffle,
  published: s.published,
  questions: s.questions, // includes correctAnswers — author only
});

/**
 * Sanitize a question's `options` for the learner take view (044, INV-8 / FR-010). The answer KEY must
 * never reach a learner for any kind: `correctAnswers` is dropped wholesale, and for `matching` the option
 * pairs' `right` (the match key) is stripped — learners see only the left prompts and the shuffled choices.
 */
const learnerOptions = (q: AssessmentSnapshot['questions'][number]): unknown[] => {
  if (q.type === 'matching') {
    const pairs = q.options as Array<{ left: string; right: string }>;
    return {
      lefts: pairs.map((p) => p.left),
      // the candidate right choices, sorted so order does not betray the pairing
      choices: [...pairs.map((p) => p.right)].sort(),
    } as unknown as unknown[];
  }
  // mcq/* expose their (non-key) display options; numeric/fill_blank/long_text/file_upload have none.
  return Array.isArray(q.options) ? q.options : [];
};

const learnerView = (s: AssessmentSnapshot, now: Date) => ({
  id: s.id,
  courseId: s.courseId,
  title: s.title,
  dueAt: s.dueAt?.toISOString() ?? null,
  timeLimitMinutes: s.timeLimitMinutes,
  maxAttempts: s.maxAttempts,
  closed: s.dueAt !== null && s.dueAt <= now,
  questions: s.questions.map((q) => ({
    id: q.id,
    position: q.position,
    type: q.type,
    prompt: q.prompt,
    options: learnerOptions(q),
    points: q.points,
  })), // correctAnswers + numeric tolerances/expected + match keys all withheld
});

/** Assessment authoring + learner take (Art. II). Author = course owner; take = enrolled learner. */
@Injectable()
export class AssessmentsService {
  constructor(
    @Inject(ASSESSMENT_REPOSITORY) private readonly repo: AssessmentRepository,
    private readonly courses: CoursesService,
    private readonly enrollments: EnrollmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(ENTITLEMENT) private readonly entitlement: EntitlementPort,
  ) {}

  async create(actor: Principal, courseId: string, title: string) {
    await this.courses.get(actor, courseId); // authorizes course owner/admin
    const a = Assessment.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      title,
      occurredAt: this.clock.now(),
    });
    await this.repo.create(a);
    return authorView(a.snapshot());
  }

  async update(actor: Principal, id: string, patch: { title?: string; rules?: AttemptRules }) {
    const a = await this.load(actor, id);
    a.editMeta(patch);
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  async setQuestions(
    actor: Principal,
    id: string,
    questions: ReadonlyArray<{ id?: string } & QuestionInput>,
  ) {
    const a = await this.load(actor, id);
    const existing = new Set(a.snapshot().questions.map((q) => q.id));
    const used = new Set<string>();
    a.setQuestions(
      questions.map((q) => {
        const qid =
          q.id !== undefined && existing.has(q.id) && !used.has(q.id) ? q.id : this.ids.uuid();
        used.add(qid);
        return { id: qid, input: q };
      }),
    );
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  async publish(actor: Principal, id: string) {
    const a = await this.load(actor, id);
    const was = a.published;
    a.publish(this.clock.now());
    await this.repo.save(a);
    if (!was) {
      await this.audit.record({
        action: 'assessment.published',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'assessment',
        resourceId: id,
        occurredAt: this.clock.now(),
      });
    }
    return authorView(a.snapshot());
  }

  async unpublish(actor: Principal, id: string) {
    const a = await this.load(actor, id);
    a.unpublish();
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  async getForAuthor(actor: Principal, id: string) {
    return authorView((await this.load(actor, id)).snapshot());
  }

  // ─── 044 question-bank / pool / rubric extensions (called by the question-bank & rubrics modules) ───

  /** 044: append snapshot questions copied from bank versions onto a draft assessment (FR-003/004). */
  async applyBankSnapshots(
    actor: Principal,
    id: string,
    items: ReadonlyArray<{
      content: QuestionContent;
      bankItemId: string;
      bankVersionId: string;
    }>,
  ) {
    const a = await this.load(actor, id);
    a.addSnapshotQuestions(items.map((it) => ({ id: this.ids.uuid(), ...it })));
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  /** 044: re-sync a single bank-linked question to a newer version content (draft only, FR-004). */
  async resyncBankQuestion(
    actor: Principal,
    id: string,
    questionId: string,
    content: QuestionContent,
    bankVersionId: string,
  ) {
    const a = await this.load(actor, id);
    a.resyncQuestion(questionId, content, bankVersionId);
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  /** 044: read a single snapshot question (provenance) — author-scoped. */
  async getQuestion(actor: Principal, id: string, questionId: string) {
    const a = await this.load(actor, id);
    const q = a.snapshot().questions.find((x) => x.id === questionId);
    if (!q) throw new NotFoundError('Question not found');
    return q;
  }

  /** 044: back the assessment by a pool drawing N (draft only, FR-005). Sufficiency is checked upstream. */
  async setPoolSection(actor: Principal, id: string, poolId: string, drawCount: number) {
    const a = await this.load(actor, id);
    a.setPoolSection(poolId, drawCount);
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  async removePoolSection(actor: Principal, id: string) {
    const a = await this.load(actor, id);
    a.removePoolSection();
    await this.repo.save(a);
  }

  /** 044: attach an assessment-level rubric + mandate flag (FR-012/FR-018). */
  async attachRubric(actor: Principal, id: string, rubricId: string, requireRubric: boolean) {
    const a = await this.load(actor, id);
    a.attachRubric(rubricId, requireRubric);
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  /** 044: opt the assessment in/out of negative marking (FR-011). */
  async setNegativeMarking(actor: Principal, id: string, on: boolean) {
    const a = await this.load(actor, id);
    a.setNegativeMarking(on);
    await this.repo.save(a);
    return authorView(a.snapshot());
  }

  /** 044: the full author snapshot (used by grading to read scoring flags). Owner-authorized. */
  async getSnapshotForAuthor(actor: Principal, id: string): Promise<AssessmentSnapshot> {
    return (await this.load(actor, id)).snapshot();
  }

  async listByCourse(actor: Principal, courseId: string) {
    await this.courses.get(actor, courseId);
    return (await this.repo.listByCourse(actor.tenantId, courseId)).map((s) => ({
      id: s.id,
      title: s.title,
      published: s.published,
      questionCount: s.questions.length,
      dueAt: s.dueAt?.toISOString() ?? null,
    }));
  }

  /** Learner take view — published + enrolled only; correct answers withheld (FR). */
  async getForLearner(actor: Principal, id: string) {
    const a = await this.repo.findById(actor.tenantId, id);
    if (!a || !a.published) throw new NotFoundError('Assessment not found');
    const s = a.snapshot();
    if (!(await this.enrollments.isEnrolled(actor.tenantId, actor.accountId, s.courseId))) {
      throw new ForbiddenError('You must be enrolled to take this assessment');
    }
    // 035 (FR-001): course-content access consults the SAME entitlement decision point as enrollment, on
    // EVERY read — not the stale enrollment row. A paid course whose fallback flipped to deny (or whose
    // 029 provider now refuses an unpaid buyer) throws EntitlementUnavailableError here, so quiz-question
    // delivery is gated live. SubmissionsService delegates to this method, so submission inherits the gate.
    await this.entitlement.isAllowed(actor.tenantId, actor.accountId, s.courseId);
    return learnerView(s, this.clock.now());
  }

  private async load(actor: Principal, id: string): Promise<Assessment> {
    const a = await this.repo.findById(actor.tenantId, id);
    if (!a) throw new NotFoundError('Assessment not found');
    await this.courses.get(actor, a.courseId); // course owner/admin authz
    return a;
  }
}
