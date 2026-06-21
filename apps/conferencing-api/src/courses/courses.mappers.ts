import type {
  Cohort,
  CohortCompletion,
  CohortSession,
  VmCourse,
  VmEnrollment,
} from '@repo/database';

import type {
  CohortCompletionDto,
  CohortDto,
  CohortSessionDto,
  CohortStatusDto,
  CompletionOutcomeDto,
  CompletionRuleDto,
  CourseDto,
  CourseStatusDto,
  EnrollmentDto,
  EnrollmentStatusDto,
} from './dto/courses.dto.js';

/**
 * Feature 037 — row → DTO mappers (T012/T016). PII-free by construction: a Course/Cohort projects
 * its business label + status (never learner data); an Enrollment projects a display-name label +
 * the identity key; a CohortCompletion projects the derived outcome + the PII-free derivation
 * snapshot + the credit/grade/expiry + the linked certificate id (NEVER a verify token). The
 * `enrolledCount` on CohortDto is supplied by the caller (a derived count, not a column).
 */

function ruleFromJson(value: unknown): CompletionRuleDto | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const out: CompletionRuleDto = {};
  if (typeof v['minSessionsAttended'] === 'number') {
    out.minSessionsAttended = v['minSessionsAttended'];
  }
  if (typeof v['minAttendancePercent'] === 'number') {
    out.minAttendancePercent = v['minAttendancePercent'];
  }
  return out.minSessionsAttended === undefined && out.minAttendancePercent === undefined
    ? null
    : out;
}

export function toCourseDto(row: VmCourse): CourseDto {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    status: row.status as CourseStatusDto,
    creditValue: row.creditValue,
    completionRule: ruleFromJson(row.completionRule),
    certificateExpiryDays: row.certificateExpiryDays,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toCohortDto(row: Cohort, enrolledCount: number): CohortDto {
  return {
    id: row.id,
    courseId: row.courseId,
    slug: row.slug,
    title: row.title,
    status: row.status as CohortStatusDto,
    instructorAccountId: row.instructorAccountId,
    capacity: row.capacity,
    waitlistEnabled: row.waitlistEnabled,
    enrolledCount,
    completionFinalizedAt:
      row.completionFinalizedAt === null ? null : row.completionFinalizedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

export function toCohortSessionDto(row: CohortSession): CohortSessionDto {
  return {
    id: row.id,
    cohortId: row.cohortId,
    meetingId: row.meetingId,
    title: row.title,
    sequence: row.sequence,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toEnrollmentDto(row: VmEnrollment): EnrollmentDto {
  return {
    id: row.id,
    cohortId: row.cohortId,
    resolvedIdentityKey: row.resolvedIdentityKey,
    accountId: row.accountId,
    displayName: row.displayName,
    status: row.status as EnrollmentStatusDto,
    waitlistPosition: row.waitlistPosition,
    enrolledAt: row.enrolledAt.toISOString(),
  };
}

export function toCohortCompletionDto(row: CohortCompletion): CohortCompletionDto {
  return {
    id: row.id,
    cohortId: row.cohortId,
    resolvedIdentityKey: row.resolvedIdentityKey,
    displayName: row.displayName,
    outcome: row.outcome as CompletionOutcomeDto,
    derivation: (row.derivation ?? {}) as Record<string, unknown>,
    creditValue: row.creditValue,
    grade: row.grade,
    certificateExpiresAt:
      row.certificateExpiresAt === null ? null : row.certificateExpiresAt.toISOString(),
    certificateId: row.certificateId,
    finalizedAt: row.finalizedAt.toISOString(),
  };
}
