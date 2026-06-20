import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import type {
  Cohort,
  CohortSession,
  Course,
  Enrollment,
} from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit } from '../common/pagination.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { CohortSessionMinter } from './cohort-session-minter.js';
import { CourseEvents } from './courses-events.js';
import {
  toCohortDto,
  toCohortSessionDto,
  toCourseDto,
  toEnrollmentDto,
} from './courses.mappers.js';
import type {
  AddCohortSessionDto,
  CohortDto,
  CohortListDto,
  CohortSessionDto,
  CohortSessionListDto,
  CourseDto,
  CourseListDto,
  CreateCohortDto,
  CreateCourseDto,
  EnrollLearnerDto,
  EnrollmentDto,
  EnrollmentListDto,
  ListCoursesQueryDto,
} from './dto/courses.dto.js';

/** Org-wide roles see/manage the whole org; HOST (the instructor) is confined to own cohorts. */
const ROLES_ORG_WIDE = new Set(['OWNER', 'ADMIN', 'AUDITOR']);

const DEFAULT_SESSION_DURATION_MIN = 60;

/**
 * Feature 037 (T016) — the REQUEST-scoped course/cohort/roster control plane (US1…US3). Over the
 * request-scoped TenantPrismaService (auto tenant-scoped at the data-access layer, Article VII) +
 * the RequestActor, so a foreign :orgId or a row outside this org is NOT_FOUND by construction
 * (FR-007). Default-deny is enforced by the controller's @RequirePermission('course:read'|
 * 'course:manage'); this service additionally narrows by OWN-SCOPE: a HOST only ever sees/mutates
 * cohorts whose instructorAccountId === actor.accountId (the booking/attendance own-scope
 * precedent), while OWNER/ADMIN/AUDITOR are org-wide.
 *
 * It NEVER injects the request-scoped MeetingsService (the request-scope trap); a cohort session
 * is a 002 meeting minted by the SINGLETON CohortSessionMinter inside this service's transaction
 * (FR-010). Enrollment is IDEMPOTENT (the @@unique([cohortId, resolvedIdentityKey]) → P2002 →
 * reuse, FR-001) and CAPACITY-BOUNDED (the ENROLLED count never exceeds Cohort.capacity — over
 * capacity → WAITLISTED FIFO when the cohort has a waitlist, else 409 COHORT_FULL, FR-002). A
 * withdraw promotes the FIFO waitlist head (FR-003). Every transition is audited PII-free (FR-009).
 * Completion + completion certificates live on the sibling cohort-completion services.
 */
@Injectable({ scope: Scope.REQUEST })
export class CoursesAdminService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly minter: CohortSessionMinter,
    private readonly audit: AuditRecorder,
  ) {}

  // --- courses (US1) ---------------------------------------------------------

  /** Create a course (DRAFT). Idempotent-shaped on (org, slug) → 409 COURSE_CONFLICT on dupe. */
  async createCourse(actor: RequestActor, dto: CreateCourseDto): Promise<CourseDto> {
    let course: Course;
    try {
      const completionRule = ruleToJson(dto.completionRule);
      course = await this.tenantPrisma.tenant.course.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          slug: dto.slug,
          title: dto.title,
          status: 'DRAFT',
          creditValue: dto.creditValue ?? 0,
          ...(completionRule !== undefined ? { completionRule } : {}),
          certificateExpiryDays: dto.certificateExpiryDays ?? null,
          createdByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      });
    } catch (error) {
      throw this.mapConflict(error, `A course with slug '${dto.slug}' already exists`);
    }
    await this.audit.record(
      CourseEvents.courseCreated({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
        courseId: course.id,
        slug: course.slug,
      }),
    );
    return toCourseDto(course);
  }

  async listCourses(actor: RequestActor, query: ListCoursesQueryDto): Promise<CourseListDto> {
    void actor; // courses are not own-scoped (the cohort is the own-scope unit); read is org-wide.
    const limit = pageLimit(query.limit);
    const where: Prisma.CourseWhereInput =
      query.status !== undefined ? { status: query.status } : {};
    const rows = await this.tenantPrisma.tenant.course.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = buildPage(rows, limit, (row) => toCourseDto(row));
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async getCourse(actor: RequestActor, courseId: string): Promise<CourseDto> {
    void actor;
    return toCourseDto(await this.requireCourse(courseId));
  }

  /** Publish a course (idempotent no-op when already PUBLISHED). */
  async publishCourse(actor: RequestActor, courseId: string): Promise<CourseDto> {
    const course = await this.requireCourse(courseId);
    if (course.status === 'PUBLISHED') return toCourseDto(course);
    if (course.status === 'ARCHIVED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'COURSE_CONFLICT',
        'An ARCHIVED course cannot be published',
      );
    }
    const updated = await this.tenantPrisma.tenant.course.update({
      where: { id: course.id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.audit.record(
      CourseEvents.coursePublished({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
        courseId: course.id,
      }),
    );
    return toCourseDto(updated);
  }

  /** Archive a course (idempotent no-op when already ARCHIVED). */
  async archiveCourse(actor: RequestActor, courseId: string): Promise<CourseDto> {
    const course = await this.requireCourse(courseId);
    if (course.status === 'ARCHIVED') return toCourseDto(course);
    const updated = await this.tenantPrisma.tenant.course.update({
      where: { id: course.id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });
    await this.audit.record(
      CourseEvents.courseArchived({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
        courseId: course.id,
      }),
    );
    return toCourseDto(updated);
  }

  // --- cohorts (US2) ---------------------------------------------------------

  /** Create a cohort run owned by the resolved instructor (HOST own-scope key). */
  async createCohort(
    actor: RequestActor,
    courseId: string,
    dto: CreateCohortDto,
  ): Promise<CohortDto> {
    const course = await this.requireCourse(courseId);
    // A HOST may only create cohorts it instructs (own-scope): coerce the instructor to self.
    const orgWide = this.isOrgWide(actor);
    const instructorAccountId = orgWide
      ? (dto.instructorAccountId ?? actor.accountId)
      : actor.accountId;
    let cohort: Cohort;
    try {
      const completionRule = ruleToJson(dto.completionRule);
      cohort = await this.tenantPrisma.tenant.cohort.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          courseId: course.id,
          slug: dto.slug,
          title: dto.title,
          status: 'OPEN',
          instructorAccountId,
          capacity: dto.capacity,
          waitlistEnabled: dto.waitlistEnabled ?? false,
          ...(completionRule !== undefined ? { completionRule } : {}),
          createdByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      });
    } catch (error) {
      throw this.mapConflict(error, `A cohort with slug '${dto.slug}' already exists`);
    }
    await this.audit.record(
      CourseEvents.cohortCreated({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
        cohortId: cohort.id,
        courseId: course.id,
        capacity: cohort.capacity,
        waitlistEnabled: cohort.waitlistEnabled,
      }),
    );
    return this.toCohortDtoWithCount(cohort);
  }

  async listCohorts(actor: RequestActor, courseId: string): Promise<CohortListDto> {
    const course = await this.requireCourse(courseId);
    const rows = await this.tenantPrisma.tenant.cohort.findMany({
      where: { courseId: course.id, ...this.cohortOwnScope(actor) },
      orderBy: { createdAt: 'desc' },
    });
    const items = await Promise.all(rows.map((c) => this.toCohortDtoWithCount(c)));
    return { items };
  }

  async getCohort(actor: RequestActor, cohortId: string): Promise<CohortDto> {
    return this.toCohortDtoWithCount(await this.requireCohort(actor, cohortId));
  }

  /** Add a cohort session = a 002 meeting minted via the singleton minter (FR-010). */
  async addCohortSession(
    actor: RequestActor,
    cohortId: string,
    dto: AddCohortSessionDto,
  ): Promise<CohortSessionDto> {
    const cohort = await this.requireCohort(actor, cohortId);
    if (cohort.status !== 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'COURSE_CONFLICT',
        'Sessions can only be added to an OPEN cohort',
      );
    }
    const startsAt = new Date(dto.startsAt);
    const sessionCount = await this.tenantPrisma.tenant.cohortSession.count({
      where: { cohortId: cohort.id },
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const { meetingId } = await this.minter.mintForCohortSession(tx, {
        organizationId: this.tenantPrisma.organizationId,
        instructorAccountId: cohort.instructorAccountId,
        title: dto.title,
        timezone: dto.timezone ?? 'Asia/Kolkata',
        durationMinutes: dto.durationMinutes ?? DEFAULT_SESSION_DURATION_MIN,
        startsAt,
      });
      const session = await tx.cohortSession.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          cohortId: cohort.id,
          meetingId,
          title: dto.title,
          sequence: sessionCount,
          createdByAccountId: actor.accountId,
          correlationId: actor.correlationId,
        },
      });
      await this.audit.record(
        CourseEvents.cohortSessionAdded({
          organizationId: this.tenantPrisma.organizationId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          cohortId: cohort.id,
          cohortSessionId: session.id,
          meetingId,
        }),
        tx,
      );
      return session;
    });
    return toCohortSessionDto(created);
  }

  async listCohortSessions(
    actor: RequestActor,
    cohortId: string,
  ): Promise<CohortSessionListDto> {
    const cohort = await this.requireCohort(actor, cohortId);
    const rows = await this.tenantPrisma.tenant.cohortSession.findMany({
      where: { cohortId: cohort.id },
      orderBy: { sequence: 'asc' },
    });
    return { items: rows.map((s) => toCohortSessionDto(s)) };
  }

  // --- roster (US3) ----------------------------------------------------------

  /**
   * Enroll a learner — IDEMPOTENT on (cohort, learner-identity) (FR-001) + CAPACITY-BOUNDED
   * (FR-002). A re-enroll of the same identity returns the standing row (no duplicate). Over
   * capacity → WAITLISTED (FIFO) when the cohort has a waitlist, else 409 COHORT_FULL.
   */
  async enroll(
    actor: RequestActor,
    cohortId: string,
    dto: EnrollLearnerDto,
  ): Promise<EnrollmentDto> {
    const cohort = await this.requireCohort(actor, cohortId);
    if (cohort.status !== 'OPEN') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'COURSE_CONFLICT',
        'Enrollment is only open for an OPEN cohort',
      );
    }
    const resolvedIdentityKey =
      dto.accountId !== undefined ? `acct:${dto.accountId}` : `guest:${slugifyName(dto.displayName)}`;

    // Idempotent: an existing (cohort, identity) row is reused — never a second row.
    const existing = await this.tenantPrisma.tenant.enrollment.findFirst({
      where: { cohortId: cohort.id, resolvedIdentityKey },
    });
    if (existing !== null) {
      // A previously-WITHDRAWN learner re-enrolling is re-activated under capacity (audited).
      if (existing.status === 'WITHDRAWN') {
        return this.reactivateWithdrawn(actor, cohort, existing);
      }
      return toEnrollmentDto(existing);
    }

    return this.prisma.$transaction(async (tx) => {
      const enrolledCount = await tx.enrollment.count({
        where: {
          organizationId: this.tenantPrisma.organizationId,
          cohortId: cohort.id,
          status: 'ENROLLED',
        },
      });
      const full = enrolledCount >= cohort.capacity;
      if (full && !cohort.waitlistEnabled) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'COHORT_FULL',
          'The cohort is at capacity and has no waitlist',
        );
      }
      const status = full ? 'WAITLISTED' : 'ENROLLED';
      const waitlistPosition = full
        ? (await this.nextWaitlistPosition(tx, cohort.id))
        : null;

      let row: Enrollment;
      try {
        row = await tx.enrollment.create({
          data: {
            organizationId: this.tenantPrisma.organizationId,
            cohortId: cohort.id,
            resolvedIdentityKey,
            accountId: dto.accountId ?? null,
            displayName: dto.displayName,
            status,
            waitlistPosition,
            enrolledByAccountId: actor.accountId,
            correlationId: actor.correlationId,
          },
        });
      } catch (error) {
        // A concurrent enroll won the unique (cohort, identity) — reuse it (idempotent, FR-001).
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          const won = await tx.enrollment.findFirst({
            where: { cohortId: cohort.id, resolvedIdentityKey },
          });
          if (won !== null) return toEnrollmentDto(won);
        }
        throw error;
      }

      await this.audit.record(
        status === 'WAITLISTED'
          ? CourseEvents.waitlisted({
              organizationId: this.tenantPrisma.organizationId,
              actorAccountId: actor.accountId,
              correlationId: actor.correlationId,
              enrollmentId: row.id,
              cohortId: cohort.id,
              resolvedIdentityKey,
              position: waitlistPosition ?? 0,
            })
          : CourseEvents.enrolled({
              organizationId: this.tenantPrisma.organizationId,
              actorAccountId: actor.accountId,
              correlationId: actor.correlationId,
              enrollmentId: row.id,
              cohortId: cohort.id,
              resolvedIdentityKey,
            }),
        tx,
      );
      return toEnrollmentDto(row);
    });
  }

  async listEnrollments(
    actor: RequestActor,
    cohortId: string,
  ): Promise<EnrollmentListDto> {
    const cohort = await this.requireCohort(actor, cohortId);
    const rows = await this.tenantPrisma.tenant.enrollment.findMany({
      where: { cohortId: cohort.id },
      orderBy: [{ status: 'asc' }, { waitlistPosition: 'asc' }, { enrolledAt: 'asc' }],
    });
    return { items: rows.map((e) => toEnrollmentDto(e)) };
  }

  /** Withdraw a learner (releases a seat); promote the FIFO waitlist head (FR-003). */
  async withdraw(
    actor: RequestActor,
    cohortId: string,
    enrollmentId: string,
  ): Promise<EnrollmentDto> {
    const cohort = await this.requireCohort(actor, cohortId);
    const enrollment = await this.tenantPrisma.tenant.enrollment.findFirst({
      where: { id: enrollmentId, cohortId: cohort.id },
    });
    if (enrollment === null) throw this.enrollmentNotFound();
    if (enrollment.status === 'WITHDRAWN') {
      return toEnrollmentDto(enrollment); // idempotent no-op.
    }
    const wasEnrolled = enrollment.status === 'ENROLLED';

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.enrollment.update({
        where: { id: enrollment.id },
        data: { status: 'WITHDRAWN', waitlistPosition: null, withdrawnAt: new Date() },
      });
      await this.audit.record(
        CourseEvents.withdrawn({
          organizationId: this.tenantPrisma.organizationId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          enrollmentId: enrollment.id,
          cohortId: cohort.id,
        }),
        tx,
      );
      // Only an ENROLLED withdraw frees a seat → promote the FIFO waitlist head (US3/FR-003).
      if (wasEnrolled) {
        await this.promoteWaitlistHead(tx, actor, cohort.id);
      }
      return toEnrollmentDto(updated);
    });
  }

  // --- helpers ---------------------------------------------------------------

  /** A WITHDRAWN learner re-enrolling is re-activated under capacity (audited). */
  private async reactivateWithdrawn(
    actor: RequestActor,
    cohort: Cohort,
    enrollment: Enrollment,
  ): Promise<EnrollmentDto> {
    return this.prisma.$transaction(async (tx) => {
      const enrolledCount = await tx.enrollment.count({
        where: {
          organizationId: this.tenantPrisma.organizationId,
          cohortId: cohort.id,
          status: 'ENROLLED',
        },
      });
      const full = enrolledCount >= cohort.capacity;
      if (full && !cohort.waitlistEnabled) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'COHORT_FULL',
          'The cohort is at capacity and has no waitlist',
        );
      }
      const status = full ? 'WAITLISTED' : 'ENROLLED';
      const waitlistPosition = full ? await this.nextWaitlistPosition(tx, cohort.id) : null;
      const updated = await tx.enrollment.update({
        where: { id: enrollment.id },
        data: { status, waitlistPosition, withdrawnAt: null, enrolledByAccountId: actor.accountId },
      });
      await this.audit.record(
        status === 'WAITLISTED'
          ? CourseEvents.waitlisted({
              organizationId: this.tenantPrisma.organizationId,
              actorAccountId: actor.accountId,
              correlationId: actor.correlationId,
              enrollmentId: updated.id,
              cohortId: cohort.id,
              resolvedIdentityKey: updated.resolvedIdentityKey,
              position: waitlistPosition ?? 0,
            })
          : CourseEvents.enrolled({
              organizationId: this.tenantPrisma.organizationId,
              actorAccountId: actor.accountId,
              correlationId: actor.correlationId,
              enrollmentId: updated.id,
              cohortId: cohort.id,
              resolvedIdentityKey: updated.resolvedIdentityKey,
            }),
        tx,
      );
      return toEnrollmentDto(updated);
    });
  }

  /** The next FIFO waitlist position for a cohort (1-based). */
  private async nextWaitlistPosition(
    tx: Prisma.TransactionClient,
    cohortId: string,
  ): Promise<number> {
    const last = await tx.enrollment.findFirst({
      where: {
        organizationId: this.tenantPrisma.organizationId,
        cohortId,
        status: 'WAITLISTED',
      },
      orderBy: { waitlistPosition: 'desc' },
      select: { waitlistPosition: true },
    });
    return (last?.waitlistPosition ?? 0) + 1;
  }

  /** Promote the lowest-position WAITLISTED enrollment for a cohort to ENROLLED + audit. */
  private async promoteWaitlistHead(
    tx: Prisma.TransactionClient,
    actor: RequestActor,
    cohortId: string,
  ): Promise<void> {
    const head = await tx.enrollment.findFirst({
      where: {
        organizationId: this.tenantPrisma.organizationId,
        cohortId,
        status: 'WAITLISTED',
      },
      orderBy: { waitlistPosition: 'asc' },
    });
    if (head === null) return;
    await tx.enrollment.update({
      where: { id: head.id },
      data: { status: 'ENROLLED', waitlistPosition: null, promotedAt: new Date() },
    });
    await this.audit.record(
      CourseEvents.promoted({
        organizationId: this.tenantPrisma.organizationId,
        actorAccountId: actor.accountId,
        correlationId: actor.correlationId,
        enrollmentId: head.id,
        cohortId,
      }),
      tx,
    );
  }

  private async toCohortDtoWithCount(cohort: Cohort): Promise<CohortDto> {
    const enrolledCount = await this.tenantPrisma.tenant.enrollment.count({
      where: { cohortId: cohort.id, status: 'ENROLLED' },
    });
    return toCohortDto(cohort, enrolledCount);
  }

  private isOrgWide(actor: RequestActor): boolean {
    const role = actor.membership?.role;
    return role !== undefined && ROLES_ORG_WIDE.has(role);
  }

  /** OWN-SCOPE filter for cohorts: HOST confined to own cohorts; org-wide roles see all. */
  private cohortOwnScope(actor: RequestActor): Prisma.CohortWhereInput {
    if (this.isOrgWide(actor)) return {};
    return { instructorAccountId: actor.accountId };
  }

  private async requireCourse(courseId: string): Promise<Course> {
    const course = await this.tenantPrisma.tenant.course.findFirst({
      where: { id: courseId },
    });
    if (course === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'COURSE_NOT_FOUND', 'Course not found');
    }
    return course;
  }

  private async requireCohort(actor: RequestActor, cohortId: string): Promise<Cohort> {
    const cohort = await this.tenantPrisma.tenant.cohort.findFirst({
      where: { id: cohortId, ...this.cohortOwnScope(actor) },
    });
    if (cohort === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'COURSE_NOT_FOUND', 'Cohort not found');
    }
    return cohort;
  }

  private enrollmentNotFound(): AppException {
    return new AppException(HttpStatus.NOT_FOUND, 'COURSE_NOT_FOUND', 'Enrollment not found');
  }

  private mapConflict(error: unknown, message: string): AppException | unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new AppException(HttpStatus.CONFLICT, 'COURSE_CONFLICT', message);
    }
    return error;
  }

  /** Exposed for the sibling completion services to share the own-scope cohort resolution. */
  async requireCohortForActor(actor: RequestActor, cohortId: string): Promise<Cohort> {
    return this.requireCohort(actor, cohortId);
  }

  /** A fresh correlation id when an actor's is absent (defensive; actor always carries one). */
  static correlationOf(actor: RequestActor): string {
    return actor.correlationId.length > 0 ? actor.correlationId : newCorrelationId();
  }

  /** Sessions for a cohort (read by the completion service via the request-scoped client). */
  async cohortSessionsOf(cohortId: string): Promise<CohortSession[]> {
    return this.tenantPrisma.tenant.cohortSession.findMany({
      where: { cohortId },
      orderBy: { sequence: 'asc' },
    });
  }
}

/** Convert the validated rule DTO to a stored Json (or null when absent/empty). */
function ruleToJson(
  rule: { minSessionsAttended?: number; minAttendancePercent?: number } | undefined,
): Prisma.InputJsonValue | undefined {
  if (rule === undefined) return undefined;
  const out: Record<string, number> = {};
  if (typeof rule.minSessionsAttended === 'number' && rule.minSessionsAttended > 0) {
    out['minSessionsAttended'] = rule.minSessionsAttended;
  }
  if (typeof rule.minAttendancePercent === 'number' && rule.minAttendancePercent > 0) {
    out['minAttendancePercent'] = rule.minAttendancePercent;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A stable, PII-light slug for a guest learner identity key (display-name → token). */
function slugifyName(displayName: string): string {
  return displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
