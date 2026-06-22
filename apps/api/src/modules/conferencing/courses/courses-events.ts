import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 037 — typed, PII-free audit-event constructors for EDUCATION courses, cohorts,
 * enrollment & completion (FR-009). Mirrors booking-events.ts / matter-events.ts: every
 * parameter shape structurally EXCLUDES a learner's PII beyond a display-name-free id, a raw
 * certificate verify token, and credentials — only ids, outcomes, counts, a credit value, a
 * grade label. Every event flows through the UNCHANGED `AuditRecorder.record(event, tx)` (the
 * live 009 hash-chained store) in the SAME transaction as the state change where one exists.
 * They consume the `course.*` / `cohort.*` / `enrollment.*` / `completion.*` action strings the
 * shared COURSE_ACTIONS catalog defines (registered in the recorder allow-list) — they do not
 * re-declare them.
 *
 * Every course action is ACCOUNT-driven (there is NO @Public learner-self-service plane in this
 * slice — courses are staff-managed), so the constructors take an `actorAccountId` directly.
 */

function courseEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actorAccountId: string;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const CourseEvents = {
  /** A course was created (instructor/admin → Course). DRAFT; slug fact only (PII-free). */
  courseCreated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    courseId: string;
    slug: string;
  }): AuditEventInput =>
    courseEvent(
      'course.created',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Course',
        targetId: p.courseId,
        correlationId: p.correlationId,
      },
      { newValue: { slug: p.slug, status: 'DRAFT' } },
    ),

  /** A course was published (instructor/admin → Course). DRAFT → PUBLISHED. */
  coursePublished: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    courseId: string;
  }): AuditEventInput =>
    courseEvent(
      'course.published',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Course',
        targetId: p.courseId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'PUBLISHED' } },
    ),

  /** A course was archived (instructor/admin → Course). → ARCHIVED. */
  courseArchived: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    courseId: string;
  }): AuditEventInput =>
    courseEvent(
      'course.archived',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Course',
        targetId: p.courseId,
        correlationId: p.correlationId,
      },
      { newValue: { status: 'ARCHIVED' } },
    ),

  /** A cohort run was created (instructor/admin → Cohort). Capacity facts only (PII-free). */
  cohortCreated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    cohortId: string;
    courseId: string;
    capacity: number;
    waitlistEnabled: boolean;
  }): AuditEventInput =>
    courseEvent(
      'cohort.created',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Cohort',
        targetId: p.cohortId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          courseId: p.courseId,
          capacity: p.capacity,
          waitlistEnabled: p.waitlistEnabled,
          status: 'OPEN',
        },
      },
    ),

  /** A cohort session (a 002 meeting) was minted + linked (instructor/admin → Cohort). */
  cohortSessionAdded: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    cohortId: string;
    cohortSessionId: string;
    meetingId: string;
  }): AuditEventInput =>
    courseEvent(
      'cohort.session_added',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Cohort',
        targetId: p.cohortId,
        correlationId: p.correlationId,
      },
      { newValue: { cohortSessionId: p.cohortSessionId, meetingId: p.meetingId } },
    ),

  /** A learner was enrolled (instructor/admin → Enrollment). The identity key, NEVER PII. */
  enrolled: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    enrollmentId: string;
    cohortId: string;
    resolvedIdentityKey: string;
  }): AuditEventInput =>
    courseEvent(
      'enrollment.enrolled',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Enrollment',
        targetId: p.enrollmentId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          cohortId: p.cohortId,
          resolvedIdentityKey: p.resolvedIdentityKey,
          status: 'ENROLLED',
        },
      },
    ),

  /** A learner joined the FIFO waitlist (instructor/admin → Enrollment). Position only. */
  waitlisted: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    enrollmentId: string;
    cohortId: string;
    resolvedIdentityKey: string;
    position: number;
  }): AuditEventInput =>
    courseEvent(
      'enrollment.waitlisted',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Enrollment',
        targetId: p.enrollmentId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          cohortId: p.cohortId,
          resolvedIdentityKey: p.resolvedIdentityKey,
          position: p.position,
          status: 'WAITLISTED',
        },
      },
    ),

  /** A learner withdrew (instructor/admin → Enrollment) — releases a seat. */
  withdrawn: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    enrollmentId: string;
    cohortId: string;
  }): AuditEventInput =>
    courseEvent(
      'enrollment.withdrawn',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Enrollment',
        targetId: p.enrollmentId,
        correlationId: p.correlationId,
      },
      { newValue: { cohortId: p.cohortId, status: 'WITHDRAWN' } },
    ),

  /** The FIFO waitlist head was promoted on a withdraw (instructor/admin → Enrollment). */
  promoted: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    enrollmentId: string;
    cohortId: string;
  }): AuditEventInput =>
    courseEvent(
      'enrollment.promoted',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'Enrollment',
        targetId: p.enrollmentId,
        correlationId: p.correlationId,
      },
      { newValue: { cohortId: p.cohortId, status: 'ENROLLED' } },
    ),

  /**
   * A learner's completion was finalized (instructor/admin → CohortCompletion). The
   * server-authoritative derived outcome + the PII-free derivation counts in newValue.
   */
  completionFinalized: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    completionId: string;
    cohortId: string;
    resolvedIdentityKey: string;
    outcome: 'PASSED' | 'FAILED';
    sessionsTotal: number;
    sessionsAttended: number;
  }): AuditEventInput =>
    courseEvent(
      'completion.finalized',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'CohortCompletion',
        targetId: p.completionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          cohortId: p.cohortId,
          resolvedIdentityKey: p.resolvedIdentityKey,
          outcome: p.outcome,
          sessionsTotal: p.sessionsTotal,
          sessionsAttended: p.sessionsAttended,
        },
      },
    ),

  /**
   * A completion certificate was issued (instructor/admin → CohortCompletion). The cert id +
   * the credit value + grade in newValue — NEVER the raw verify token (FR-009/FR-011).
   */
  completionCertificateIssued: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    completionId: string;
    cohortId: string;
    certificateId: string;
    creditValue: number;
    grade: string | null;
  }): AuditEventInput =>
    courseEvent(
      'completion.certificate_issued',
      {
        organizationId: p.organizationId,
        actorAccountId: p.actorAccountId,
        targetType: 'CohortCompletion',
        targetId: p.completionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          cohortId: p.cohortId,
          certificateId: p.certificateId,
          creditValue: p.creditValue,
          grade: p.grade,
        },
      },
    ),
} as const;

export type CourseEventConstructors = typeof CourseEvents;
