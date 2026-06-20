import { AggregateRoot, type DomainEvent, ValidationFailedError } from '@repo/shared-kernel';

import {
  type QuestionContent,
  type QuestionData,
  type QuestionInput,
  validateQuestion,
} from './question';

export interface AssessmentSnapshot {
  id: string;
  tenantId: string;
  courseId: string;
  title: string;
  dueAt: Date | null;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  shuffle: boolean;
  published: boolean;
  questions: QuestionData[];
  /** 044: scoring + attachment flags (FR-011/FR-018/FR-005/FR-012). */
  negativeMarking: boolean;
  requireRubric: boolean;
  rubricId: string | null;
  poolId: string | null;
  poolDrawCount: number | null;
}

export interface AttemptRules {
  dueAt?: Date | null;
  timeLimitMinutes?: number | null;
  maxAttempts?: number;
  shuffle?: boolean;
}

export class AssessmentNotPublishableError extends ValidationFailedError {
  constructor() {
    super('An assessment needs at least one question to publish', [
      { field: 'questions', message: 'at least one required' },
    ]);
  }
}
export class CannotEditPublishedAssessmentError extends ValidationFailedError {
  constructor() {
    super('Questions can only be edited while the assessment is a draft', [
      { field: 'questions', message: 'draft only' },
    ]);
  }
}

const assertTitle = (t: string): string => {
  const v = t.trim();
  if (v.length < 1 || v.length > 200) {
    throw new ValidationFailedError('Assessment title must be 1–200 characters', [
      { field: 'title', message: 'length 1..200' },
    ]);
  }
  return v;
};

/** Assessment aggregate (Art. II). Authoring + attempt rules; publish requires ≥1 question. */
export class Assessment extends AggregateRoot<string> {
  private constructor(private s: AssessmentSnapshot) {
    super(s.id);
  }

  static create(input: {
    id: string;
    tenantId: string;
    courseId: string;
    title: string;
    occurredAt: Date;
  }): Assessment {
    const a = new Assessment({
      id: input.id,
      tenantId: input.tenantId,
      courseId: input.courseId,
      title: assertTitle(input.title),
      dueAt: null,
      timeLimitMinutes: null,
      maxAttempts: 1,
      shuffle: false,
      published: false,
      questions: [],
      negativeMarking: false,
      requireRubric: false,
      rubricId: null,
      poolId: null,
      poolDrawCount: null,
    });
    a.addEvent(a.event('AssessmentCreated', input.occurredAt));
    return a;
  }

  static rehydrate(s: AssessmentSnapshot): Assessment {
    return new Assessment(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get courseId(): string {
    return this.s.courseId;
  }
  get published(): boolean {
    return this.s.published;
  }
  get poolId(): string | null {
    return this.s.poolId;
  }
  get poolDrawCount(): number | null {
    return this.s.poolDrawCount;
  }

  editMeta(patch: { title?: string; rules?: AttemptRules }): void {
    if (patch.title !== undefined) this.s.title = assertTitle(patch.title);
    const r = patch.rules;
    if (r) {
      if (r.dueAt !== undefined) this.s.dueAt = r.dueAt;
      if (r.timeLimitMinutes !== undefined) {
        if (
          r.timeLimitMinutes !== null &&
          (!Number.isInteger(r.timeLimitMinutes) || r.timeLimitMinutes < 0)
        ) {
          throw new ValidationFailedError('timeLimitMinutes must be a non-negative integer');
        }
        this.s.timeLimitMinutes = r.timeLimitMinutes;
      }
      if (r.maxAttempts !== undefined) {
        if (!Number.isInteger(r.maxAttempts) || r.maxAttempts < 1) {
          throw new ValidationFailedError('maxAttempts must be ≥ 1');
        }
        this.s.maxAttempts = r.maxAttempts;
      }
      if (r.shuffle !== undefined) this.s.shuffle = r.shuffle;
    }
  }

  setQuestions(items: ReadonlyArray<{ id: string; input: QuestionInput }>): void {
    if (this.s.published) throw new CannotEditPublishedAssessmentError();
    this.s.questions = items.map((x, i) => {
      const w = x.input.weight ?? 1;
      if (!Number.isInteger(w) || w < 0) {
        throw new ValidationFailedError('question weight must be a non-negative integer');
      }
      return {
        id: x.id,
        position: i,
        ...validateQuestion(x.input),
        weight: w,
        bankItemId: x.input.bankItemId ?? null,
        bankVersionId: x.input.bankVersionId ?? null,
      };
    });
  }

  /**
   * 044: snapshot-on-add (FR-003/FR-004). Append banked items as immutable COPIES on a DRAFT assessment,
   * stamped with the exact `bankVersionId` so later bank edits never mutate them.
   */
  addSnapshotQuestions(
    items: ReadonlyArray<{
      id: string;
      content: QuestionContent;
      bankItemId: string;
      bankVersionId: string;
      weight?: number;
    }>,
  ): void {
    if (this.s.published) throw new CannotEditPublishedAssessmentError();
    let pos = this.s.questions.length;
    for (const it of items) {
      this.s.questions.push({
        id: it.id,
        position: pos,
        ...it.content,
        weight: it.weight ?? 1,
        bankItemId: it.bankItemId,
        bankVersionId: it.bankVersionId,
      });
      pos += 1;
    }
  }

  /** 044: re-sync a single snapshot question to a newer bank version — DRAFT only (FR-004). */
  resyncQuestion(questionId: string, content: QuestionContent, bankVersionId: string): void {
    if (this.s.published) throw new CannotEditPublishedAssessmentError();
    const q = this.s.questions.find((x) => x.id === questionId);
    if (!q) throw new ValidationFailedError('Question not found on this assessment');
    if (!q.bankItemId) {
      throw new ValidationFailedError('Only a bank-linked question can be re-synced', [
        { field: 'questionId', message: 'not bank-linked' },
      ]);
    }
    q.type = content.type;
    q.prompt = content.prompt;
    q.options = content.options;
    q.correctAnswers = content.correctAnswers;
    q.points = content.points;
    q.bankVersionId = bankVersionId;
  }

  /** 044: back the assessment by a pool drawing N — DRAFT only (FR-005). Sufficiency checked in the service. */
  setPoolSection(poolId: string, drawCount: number): void {
    if (this.s.published) throw new CannotEditPublishedAssessmentError();
    if (!Number.isInteger(drawCount) || drawCount < 1) {
      throw new ValidationFailedError('drawCount must be ≥ 1');
    }
    this.s.poolId = poolId;
    this.s.poolDrawCount = drawCount;
  }

  removePoolSection(): void {
    if (this.s.published) throw new CannotEditPublishedAssessmentError();
    this.s.poolId = null;
    this.s.poolDrawCount = null;
  }

  /** 044: attach a rubric (assessment-level) + mandate flag (FR-012/FR-018). */
  attachRubric(rubricId: string, requireRubric: boolean): void {
    this.s.rubricId = rubricId;
    this.s.requireRubric = requireRubric;
  }

  /** 044: opt in / out of negative marking (FR-011, off by default). */
  setNegativeMarking(on: boolean): void {
    this.s.negativeMarking = on;
  }

  publish(now: Date): void {
    if (this.s.published) return;
    if (this.s.questions.length === 0 && this.s.poolId === null) {
      throw new AssessmentNotPublishableError();
    }
    this.s.published = true;
    this.addEvent(this.event('AssessmentPublished', now));
  }

  unpublish(): void {
    this.s.published = false;
  }

  snapshot(): AssessmentSnapshot {
    return {
      ...this.s,
      questions: this.s.questions.map((q) => ({
        ...q,
        options: [...q.options],
        correctAnswers: [...q.correctAnswers],
      })),
    };
  }

  private event(name: string, occurredAt: Date): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { assessmentId: this.id, courseId: this.s.courseId },
    };
  }
}
