import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { MAX_PAGE_LIMIT } from '../../common/pagination.js';

/**
 * Feature 037 — course / cohort / enrollment / completion DTOs (US1…US6). The whole surface is
 * `@OrgScoped` + `@RequirePermission('course:read'|'course:manage')` (there is NO @Public plane —
 * courses are staff-managed). Every property carries an explicit `@ApiProperty({ type })` (repo
 * gotcha — tsx/esbuild emit no decorator metadata). No DTO ever projects a learner's PII beyond a
 * display-name label, and the completion-certificate verify URL is returned ONCE at issuance.
 */

// --- wire enums --------------------------------------------------------------

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatusDto = (typeof COURSE_STATUSES)[number];

export const COHORT_STATUSES = ['OPEN', 'COMPLETED'] as const;
export type CohortStatusDto = (typeof COHORT_STATUSES)[number];

export const ENROLLMENT_STATUSES = ['ENROLLED', 'WAITLISTED', 'WITHDRAWN'] as const;
export type EnrollmentStatusDto = (typeof ENROLLMENT_STATUSES)[number];

export const COMPLETION_OUTCOMES = ['PASSED', 'FAILED'] as const;
export type CompletionOutcomeDto = (typeof COMPLETION_OUTCOMES)[number];

// --- the PII-free completion-rule shape (request + response) -----------------

/** A PII-free completion rule ({ minSessionsAttended?, minAttendancePercent? }). */
export class CompletionRuleDto {
  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    description: 'minimum sessions attended (inclusive)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  minSessionsAttended?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: 100,
    description: 'minimum % of sessions attended (inclusive)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  minAttendancePercent?: number;
}

// --- request shapes (class-validator) ----------------------------------------

/** POST /orgs/:orgId/courses — create a course (idempotent on slug). */
export class CreateCourseDto {
  @ApiProperty({ type: String, description: 'a stable per-org identifier (unique per org)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  slug!: string;

  @ApiProperty({ type: String, description: 'a business label for the course (no PII)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    description: 'the course credit value carried onto a completion certificate',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  creditValue?: number;

  @ApiPropertyOptional({
    type: CompletionRuleDto,
    description: 'the PII-free completion rule (omit ⇒ SAFE_DEFAULT all-sessions)',
  })
  @IsOptional()
  @Type(() => CompletionRuleDto)
  completionRule?: CompletionRuleDto;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    description: 'optional certificate validity window (days); omit ⇒ never expires',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  certificateExpiryDays?: number;
}

/** POST /orgs/:orgId/courses/:id/cohorts — create a cohort run. */
export class CreateCohortDto {
  @ApiProperty({ type: String, description: 'a stable per-org identifier (unique per org)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  slug!: string;

  @ApiProperty({ type: String, description: 'a business label for the cohort run (no PII)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @ApiProperty({ type: Number, minimum: 1, description: 'the maximum ENROLLED count (> 0)' })
  @IsInt()
  @Min(1)
  capacity!: number;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'admit FIFO overflow to a waitlist (default false)',
  })
  @IsOptional()
  @IsBoolean()
  waitlistEnabled?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'the instructor account (HOST own-scope key); defaults to the creating actor',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  instructorAccountId?: string;

  @ApiPropertyOptional({
    type: CompletionRuleDto,
    description: 'an optional cohort-specific completion rule (overrides the course rule)',
  })
  @IsOptional()
  @Type(() => CompletionRuleDto)
  completionRule?: CompletionRuleDto;
}

/** POST /orgs/:orgId/courses/cohorts/:cohortId/sessions — add a cohort session (a 002 meeting). */
export class AddCohortSessionDto {
  @ApiProperty({ type: String, description: 'a business label for the session (no PII)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title!: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'the session start (ISO-8601)' })
  @IsString()
  @IsNotEmpty()
  startsAt!: string;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    description: 'the session duration in minutes (default 60)',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationMinutes?: number;

  @ApiPropertyOptional({
    type: String,
    description: 'the IANA timezone (defaults to the org default)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  timezone?: string;
}

/** POST /orgs/:orgId/courses/cohorts/:cohortId/enrollments — enroll a learner (idempotent). */
export class EnrollLearnerDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'the learner account id; omit for a guest display-name learner',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  accountId?: string;

  @ApiProperty({ type: String, description: "the learner's display name (a label, no other PII)" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  displayName!: string;
}

/** GET /orgs/:orgId/courses — list query. */
export class ListCoursesQueryDto {
  @ApiPropertyOptional({ enum: COURSE_STATUSES })
  @IsOptional()
  @IsEnum(COURSE_STATUSES)
  status?: CourseStatusDto;

  @ApiPropertyOptional({ type: Number, default: 25, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  cursor?: string;
}

// --- response shapes ---------------------------------------------------------

/** CourseDto — the course record (PII-free: title is a business label). */
export class CourseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  slug!: string;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ enum: COURSE_STATUSES })
  status!: CourseStatusDto;

  @ApiProperty({ type: Number })
  creditValue!: number;

  @ApiProperty({ type: CompletionRuleDto, nullable: true })
  completionRule!: CompletionRuleDto | null;

  @ApiProperty({ type: Number, nullable: true })
  certificateExpiryDays!: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** CourseListDto — a page of courses. */
export class CourseListDto {
  @ApiProperty({ type: [CourseDto] })
  items!: CourseDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

/** CohortDto — a cohort run (PII-free). */
export class CohortDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  courseId!: string;

  @ApiProperty({ type: String })
  slug!: string;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ enum: COHORT_STATUSES })
  status!: CohortStatusDto;

  @ApiProperty({ type: String, format: 'uuid' })
  instructorAccountId!: string;

  @ApiProperty({ type: Number })
  capacity!: number;

  @ApiProperty({ type: Boolean })
  waitlistEnabled!: boolean;

  @ApiProperty({ type: Number, description: 'the current ENROLLED count' })
  enrolledCount!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completionFinalizedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** CohortListDto — a course's cohorts. */
export class CohortListDto {
  @ApiProperty({ type: [CohortDto] })
  items!: CohortDto[];
}

/** CohortSessionDto — a cohort session (a 002 meeting). */
export class CohortSessionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  cohortId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: Number })
  sequence!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** CohortSessionListDto — a cohort's sessions, ordered. */
export class CohortSessionListDto {
  @ApiProperty({ type: [CohortSessionDto] })
  items!: CohortSessionDto[];
}

/** EnrollmentDto — a learner in a cohort (PII: a display-name label only). */
export class EnrollmentDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  cohortId!: string;

  @ApiProperty({ type: String })
  resolvedIdentityKey!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  accountId!: string | null;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ enum: ENROLLMENT_STATUSES })
  status!: EnrollmentStatusDto;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'the FIFO waitlist position when WAITLISTED',
  })
  waitlistPosition!: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  enrolledAt!: string;
}

/** EnrollmentListDto — a cohort's roster. */
export class EnrollmentListDto {
  @ApiProperty({ type: [EnrollmentDto] })
  items!: EnrollmentDto[];
}

/** CohortCompletionDto — a learner's append-only, attendance-derived completion record. */
export class CohortCompletionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  cohortId!: string;

  @ApiProperty({ type: String })
  resolvedIdentityKey!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ enum: COMPLETION_OUTCOMES })
  outcome!: CompletionOutcomeDto;

  @ApiProperty({
    type: Object,
    description: 'PII-free derivation snapshot (counts + applied rule source)',
  })
  derivation!: Record<string, unknown>;

  @ApiProperty({ type: Number })
  creditValue!: number;

  @ApiProperty({ type: String, nullable: true })
  grade!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  certificateExpiresAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'the linked 013 Certificate when a completion certificate was issued',
  })
  certificateId!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  finalizedAt!: string;
}

/** CohortCompletionListDto — a cohort's completions. */
export class CohortCompletionListDto {
  @ApiProperty({ type: [CohortCompletionDto] })
  items!: CohortCompletionDto[];
}

/** FinalizeCompletionsResultDto — the finalize summary (US4). */
export class FinalizeCompletionsResultDto {
  @ApiProperty({ type: Number, description: 'the number of enrolled learners evaluated' })
  evaluated!: number;

  @ApiProperty({ type: Number, description: 'the number derived PASSED' })
  passed!: number;

  @ApiProperty({ type: Number, description: 'the number derived FAILED' })
  failed!: number;

  @ApiProperty({ type: [CohortCompletionDto] })
  items!: CohortCompletionDto[];
}

/** IssueCompletionCertificateResultDto — the certificate issuance result (US5). */
export class IssueCompletionCertificateResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  completionId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  certificateId!: string;

  @ApiProperty({ type: Number })
  creditValue!: number;

  @ApiProperty({ type: String, nullable: true })
  grade!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  certificateExpiresAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'the verify link; present ONLY when the certificate was newly minted on this run',
  })
  verifyUrl!: string | null;
}
