import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { ENTITLEMENT } from '../../auth/auth.tokens';
import type { EntitlementPort } from '../../auth/domain/ports';
import { EntitlementUnavailableError } from '../../entitlement/domain/entitlement.errors';
import { Enrollment, type EnrollmentSnapshot } from '../domain/enrollment';
import {
  CourseNotEnrollableError,
  EnrollForbiddenError,
  EnrollmentNotFoundError,
} from '../domain/errors';
import type { CourseLookupPort, EnrollmentRepository } from '../domain/ports';
import { COURSE_LOOKUP, ENROLLMENT_REPOSITORY } from '../enrollments.tokens';

export interface EnrollmentView {
  id: string;
  courseId: string;
  learnerId: string;
  status: string;
  enrolledAt: string;
}

const toView = (s: EnrollmentSnapshot): EnrollmentView => ({
  id: s.id,
  courseId: s.courseId,
  learnerId: s.learnerId,
  status: s.status,
  enrolledAt: s.enrolledAt.toISOString(),
});

/** Enrollment use cases (Art. II/IV). One-tenant invariant; entitlement-gated; idempotent enroll. */
@Injectable()
export class EnrollmentsService {
  constructor(
    @Inject(ENROLLMENT_REPOSITORY) private readonly repo: EnrollmentRepository,
    @Inject(COURSE_LOOKUP) private readonly courses: CourseLookupPort,
    @Inject(ENTITLEMENT) private readonly entitlement: EntitlementPort,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async enroll(actor: Principal, courseId: string, learnerId?: string): Promise<EnrollmentView> {
    const learner = learnerId ?? actor.accountId;
    this.assertCanManage(actor, learner);
    if (!(await this.courses.isPublished(actor.tenantId, courseId)))
      throw new CourseNotEnrollableError();
    // The entitlement port is the 035 guard (rebound onto the 008 ENTITLEMENT token): a deny-mode
    // refusal throws EntitlementUnavailableError from inside isAllowed, which propagates here. A
    // boolean-style `false` (a real provider answering "no") is mapped to the same distinct code so the
    // refusal is always ENTITLEMENT_UNAVAILABLE, never the generic FORBIDDEN.
    if (!(await this.entitlement.isAllowed(actor.tenantId, learner, courseId))) {
      throw new EntitlementUnavailableError();
    }
    const now = this.clock.now();

    const existing = await this.repo.findByLearnerCourse(actor.tenantId, courseId, learner);
    if (existing) {
      existing.reactivate(now); // no-op if already active (idempotent re-enroll)
      await this.repo.save(existing);
      return toView(existing.snapshot());
    }

    const enrollment = Enrollment.enroll({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      learnerId: learner,
      occurredAt: now,
    });
    try {
      await this.repo.create(enrollment);
    } catch {
      // lost the unique (tenant, course, learner) race — return the winner
      const winner = await this.repo.findByLearnerCourse(actor.tenantId, courseId, learner);
      if (winner) return toView(winner.snapshot());
      throw new CourseNotEnrollableError();
    }
    await this.audit.record({
      action: 'enrollment.enrolled',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'enrollment',
      resourceId: enrollment.snapshot().id,
      metadata: { courseId, learnerId: learner },
      occurredAt: now,
    });
    return toView(enrollment.snapshot());
  }

  async withdraw(actor: Principal, courseId: string, learnerId?: string): Promise<void> {
    const learner = learnerId ?? actor.accountId;
    this.assertCanManage(actor, learner);
    const enrollment = await this.repo.findByLearnerCourse(actor.tenantId, courseId, learner);
    if (!enrollment) throw new EnrollmentNotFoundError();
    enrollment.withdraw(this.clock.now());
    await this.repo.save(enrollment);
    await this.audit.record({
      action: 'enrollment.withdrawn',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'enrollment',
      resourceId: enrollment.snapshot().id,
      metadata: { courseId, learnerId: learner },
      occurredAt: this.clock.now(),
    });
  }

  async listMine(actor: Principal): Promise<EnrollmentView[]> {
    const rows = await this.repo.listByLearner(actor.tenantId, actor.accountId);
    return rows.filter((e) => e.status === 'active').map(toView);
  }

  /** Used by content features (012/016) to gate access to a course's material (FR: access via policy). */
  isEnrolled(tenantId: string, learnerId: string, courseId: string): Promise<boolean> {
    return this.repo.isActive(tenantId, courseId, learnerId);
  }

  private assertCanManage(actor: Principal, learner: string): void {
    if (learner === actor.accountId) return; // self-enroll / self-withdraw
    if (!this.policy.canManageMembers(actor, actor.tenantId)) throw new EnrollForbiddenError();
  }
}
