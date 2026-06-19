import { AggregateRoot, type DomainEvent } from '@repo/shared-kernel';

export type EnrollmentStatus = 'active' | 'withdrawn' | 'access_suspended';

export interface EnrollmentSnapshot {
  id: string;
  tenantId: string;
  courseId: string;
  learnerId: string;
  status: EnrollmentStatus;
  enrolledAt: Date;
  withdrawnAt: Date | null;
}

/** Enrollment aggregate (Art. II/IV). Belongs to exactly one organization; one per (course, learner). */
export class Enrollment extends AggregateRoot<string> {
  private constructor(private s: EnrollmentSnapshot) {
    super(s.id);
  }

  static enroll(input: {
    id: string;
    tenantId: string;
    courseId: string;
    learnerId: string;
    occurredAt: Date;
  }): Enrollment {
    const e = new Enrollment({
      id: input.id,
      tenantId: input.tenantId,
      courseId: input.courseId,
      learnerId: input.learnerId,
      status: 'active',
      enrolledAt: input.occurredAt,
      withdrawnAt: null,
    });
    e.addEvent(e.event('LearnerEnrolled', input.occurredAt));
    return e;
  }

  static rehydrate(s: EnrollmentSnapshot): Enrollment {
    return new Enrollment(s);
  }

  get status(): EnrollmentStatus {
    return this.s.status;
  }

  reactivate(now: Date): void {
    if (this.s.status === 'active') return;
    this.s.status = 'active';
    this.s.withdrawnAt = null;
    this.s.enrolledAt = now;
    this.addEvent(this.event('LearnerEnrolled', now));
  }

  withdraw(now: Date): void {
    if (this.s.status === 'withdrawn') return;
    this.s.status = 'withdrawn';
    this.s.withdrawnAt = now;
    this.addEvent(this.event('LearnerWithdrawn', now));
  }

  snapshot(): EnrollmentSnapshot {
    return { ...this.s };
  }

  private event(name: string, occurredAt: Date): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { enrollmentId: this.id, courseId: this.s.courseId, learnerId: this.s.learnerId },
    };
  }
}
