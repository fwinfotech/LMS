import { AggregateRoot, type DomainEvent, ValidationFailedError } from '@repo/shared-kernel';

import { type QuestionData, type QuestionInput, validateQuestion } from './question';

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
    this.s.questions = items.map((x, i) => ({
      id: x.id,
      position: i,
      ...validateQuestion(x.input),
    }));
  }

  publish(now: Date): void {
    if (this.s.published) return;
    if (this.s.questions.length === 0) throw new AssessmentNotPublishableError();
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
