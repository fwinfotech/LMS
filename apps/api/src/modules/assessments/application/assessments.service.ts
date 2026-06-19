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
import type { QuestionInput } from '../domain/question';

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
    options: q.options,
    points: q.points,
  })), // correctAnswers stripped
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
