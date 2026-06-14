import { AggregateRoot, type DomainEvent, InvalidStateTransitionError } from '@repo/shared-kernel';

export type SubmissionStatus = 'submitted' | 'grading' | 'graded';

export interface AnswerEntry {
  questionId: string;
  response: (number | string)[];
}

export interface SubmissionSnapshot {
  id: string;
  tenantId: string;
  assessmentId: string;
  courseId: string;
  learnerId: string;
  attemptNumber: number;
  answers: AnswerEntry[];
  fileAssetIds: string[];
  status: SubmissionStatus;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  gradedAt: Date | null;
  gradedBy: string | null;
  submittedAt: Date;
}

export class MaxAttemptsReachedError extends InvalidStateTransitionError {
  constructor() {
    super('No attempts remaining for this assessment');
  }
}
export class AssessmentClosedError extends InvalidStateTransitionError {
  constructor() {
    super('This assessment is past its due date');
  }
}
export class FilesNotReadyError extends InvalidStateTransitionError {
  constructor(keys: readonly string[]) {
    super(`Referenced files are not available: ${keys.join(', ')}`);
  }
}

/** Submission aggregate (Art. II). Captured once per attempt; grade can only be applied to an existing one. */
export class Submission extends AggregateRoot<string> {
  private constructor(private s: SubmissionSnapshot) {
    super(s.id);
  }

  static submit(input: {
    id: string;
    tenantId: string;
    assessmentId: string;
    courseId: string;
    learnerId: string;
    attemptNumber: number;
    answers: AnswerEntry[];
    fileAssetIds: string[];
    occurredAt: Date;
  }): Submission {
    const sub = new Submission({
      id: input.id,
      tenantId: input.tenantId,
      assessmentId: input.assessmentId,
      courseId: input.courseId,
      learnerId: input.learnerId,
      attemptNumber: input.attemptNumber,
      answers: input.answers,
      fileAssetIds: input.fileAssetIds,
      status: 'submitted',
      score: null,
      maxScore: null,
      feedback: null,
      gradedAt: null,
      gradedBy: null,
      submittedAt: input.occurredAt,
    });
    sub.addEvent(sub.event('SubmissionReceived', input.occurredAt));
    return sub;
  }

  static rehydrate(s: SubmissionSnapshot): Submission {
    return new Submission(s);
  }

  get learnerId(): string {
    return this.s.learnerId;
  }
  get assessmentId(): string {
    return this.s.assessmentId;
  }
  get answers(): readonly AnswerEntry[] {
    return this.s.answers;
  }

  /** Apply a grade (called by 019 after loading — guarantees the submission exists first). */
  recordGrade(
    grade: { score: number; maxScore: number; feedback: string | null; gradedBy: string },
    now: Date,
  ): void {
    this.s.score = grade.score;
    this.s.maxScore = grade.maxScore;
    this.s.feedback = grade.feedback;
    this.s.gradedBy = grade.gradedBy;
    this.s.gradedAt = now;
    this.s.status = 'graded';
    this.addEvent(
      this.event('GradeCalculated', now, { score: grade.score, maxScore: grade.maxScore }),
    );
  }

  snapshot(): SubmissionSnapshot {
    return {
      ...this.s,
      answers: this.s.answers.map((a) => ({ ...a })),
      fileAssetIds: [...this.s.fileAssetIds],
    };
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: {
        submissionId: this.id,
        assessmentId: this.s.assessmentId,
        learnerId: this.s.learnerId,
        ...extra,
      },
    };
  }
}
