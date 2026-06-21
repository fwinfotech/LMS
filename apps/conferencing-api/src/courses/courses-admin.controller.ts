import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CohortCompletionService } from './cohort-completion.service.js';
import { CohortCompletionCertificateService } from './cohort-completion-certificate.service.js';
import { CoursesAdminService } from './courses-admin.service.js';
import {
  AddCohortSessionDto,
  CohortCompletionListDto,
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
  FinalizeCompletionsResultDto,
  IssueCompletionCertificateResultDto,
  ListCoursesQueryDto,
} from './dto/courses.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * Feature 037 (T019) — the admin control plane for EDUCATION courses, cohorts, enrollment &
 * completion (US1…US6). `@OrgScoped` + `TenantPrismaService` + `@RequirePermission`. Read =
 * course:read (Owner/Admin/Auditor + Host own-scope, non-mutating); manage = course:manage
 * (Owner/Admin + Host own-scope, NOT MFA-gated — the attendance:manage / booking:manage
 * precedent). A non-permitted caller → 403 (default-deny, FR-008); a foreign :orgId / a cohort
 * outside the actor's own-scope → 404 (tenant + own-scope isolation, indistinguishable from
 * nonexistent; FR-007). There is NO @Public learner-self-service surface in this slice.
 */
@ApiTags('courses')
@Controller('orgs/:orgId/courses')
export class CoursesAdminController {
  constructor(
    private readonly courses: CoursesAdminService,
    private readonly completions: CohortCompletionService,
    private readonly certificates: CohortCompletionCertificateService,
  ) {}

  // --- courses (US1) ---------------------------------------------------------

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a course (DRAFT; idempotent on slug) — course:manage' })
  @ApiCreatedResponse({ type: CourseDto })
  async createCourse(@Body() dto: CreateCourseDto, @Req() req: ActorRequest): Promise<CourseDto> {
    return this.courses.createCourse(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org courses (filterable, cursor-paged) — course:read' })
  @ApiOkResponse({ type: CourseListDto })
  async listCourses(
    @Query() query: ListCoursesQueryDto,
    @Req() req: ActorRequest,
  ): Promise<CourseListDto> {
    return this.courses.listCourses(actorOf(req), query);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get(':courseId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'courseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one course — course:read' })
  @ApiOkResponse({ type: CourseDto })
  async getCourse(
    @Param('courseId') courseId: string,
    @Req() req: ActorRequest,
  ): Promise<CourseDto> {
    return this.courses.getCourse(actorOf(req), courseId);
  }

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post(':courseId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'courseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Publish a course (idempotent) — course:manage' })
  @ApiOkResponse({ type: CourseDto })
  async publishCourse(
    @Param('courseId') courseId: string,
    @Req() req: ActorRequest,
  ): Promise<CourseDto> {
    return this.courses.publishCourse(actorOf(req), courseId);
  }

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post(':courseId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'courseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Archive a course (idempotent) — course:manage' })
  @ApiOkResponse({ type: CourseDto })
  async archiveCourse(
    @Param('courseId') courseId: string,
    @Req() req: ActorRequest,
  ): Promise<CourseDto> {
    return this.courses.archiveCourse(actorOf(req), courseId);
  }

  // --- cohorts (US2) ---------------------------------------------------------

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post(':courseId/cohorts')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'courseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a cohort run (Host own-scope instructor) — course:manage' })
  @ApiCreatedResponse({ type: CohortDto })
  async createCohort(
    @Param('courseId') courseId: string,
    @Body() dto: CreateCohortDto,
    @Req() req: ActorRequest,
  ): Promise<CohortDto> {
    return this.courses.createCohort(actorOf(req), courseId, dto);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get(':courseId/cohorts')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'courseId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a course's cohorts (org-wide / Host own-scope) — course:read" })
  @ApiOkResponse({ type: CohortListDto })
  async listCohorts(
    @Param('courseId') courseId: string,
    @Req() req: ActorRequest,
  ): Promise<CohortListDto> {
    return this.courses.listCohorts(actorOf(req), courseId);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get('cohorts/:cohortId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one cohort — course:read' })
  @ApiOkResponse({ type: CohortDto })
  async getCohort(
    @Param('cohortId') cohortId: string,
    @Req() req: ActorRequest,
  ): Promise<CohortDto> {
    return this.courses.getCohort(actorOf(req), cohortId);
  }

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post('cohorts/:cohortId/sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Add a cohort session (mints a 002 meeting + join links) — course:manage',
  })
  @ApiCreatedResponse({ type: CohortSessionDto })
  async addCohortSession(
    @Param('cohortId') cohortId: string,
    @Body() dto: AddCohortSessionDto,
    @Req() req: ActorRequest,
  ): Promise<CohortSessionDto> {
    return this.courses.addCohortSession(actorOf(req), cohortId, dto);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get('cohorts/:cohortId/sessions')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a cohort's sessions (ordered) — course:read" })
  @ApiOkResponse({ type: CohortSessionListDto })
  async listCohortSessions(
    @Param('cohortId') cohortId: string,
    @Req() req: ActorRequest,
  ): Promise<CohortSessionListDto> {
    return this.courses.listCohortSessions(actorOf(req), cohortId);
  }

  // --- roster (US3) ----------------------------------------------------------

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post('cohorts/:cohortId/enrollments')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Enroll a learner (idempotent, capacity-bounded → 409 COHORT_FULL) — course:manage',
  })
  @ApiCreatedResponse({ type: EnrollmentDto })
  async enroll(
    @Param('cohortId') cohortId: string,
    @Body() dto: EnrollLearnerDto,
    @Req() req: ActorRequest,
  ): Promise<EnrollmentDto> {
    return this.courses.enroll(actorOf(req), cohortId, dto);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get('cohorts/:cohortId/enrollments')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a cohort's roster (enrolled + FIFO waitlist) — course:read" })
  @ApiOkResponse({ type: EnrollmentListDto })
  async listEnrollments(
    @Param('cohortId') cohortId: string,
    @Req() req: ActorRequest,
  ): Promise<EnrollmentListDto> {
    return this.courses.listEnrollments(actorOf(req), cohortId);
  }

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post('cohorts/:cohortId/enrollments/:enrollmentId/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'enrollmentId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Withdraw a learner + promote the FIFO waitlist head — course:manage' })
  @ApiOkResponse({ type: EnrollmentDto })
  async withdraw(
    @Param('cohortId') cohortId: string,
    @Param('enrollmentId') enrollmentId: string,
    @Req() req: ActorRequest,
  ): Promise<EnrollmentDto> {
    return this.courses.withdraw(actorOf(req), cohortId, enrollmentId);
  }

  // --- completion (US4/US5/US6) ----------------------------------------------

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post('cohorts/:cohortId/completions/finalize')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Finalize attendance-derived completion for every enrolled learner (append-only) — course:manage',
  })
  @ApiOkResponse({ type: FinalizeCompletionsResultDto })
  async finalizeCompletions(
    @Param('cohortId') cohortId: string,
    @Req() req: ActorRequest,
  ): Promise<FinalizeCompletionsResultDto> {
    return this.completions.finalize(actorOf(req), cohortId);
  }

  @OrgScoped()
  @RequirePermission('course:read')
  @Get('cohorts/:cohortId/completions')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a cohort's completions — course:read" })
  @ApiOkResponse({ type: CohortCompletionListDto })
  async listCompletions(
    @Param('cohortId') cohortId: string,
    @Req() req: ActorRequest,
  ): Promise<CohortCompletionListDto> {
    return this.completions.listCompletions(actorOf(req), cohortId);
  }

  @OrgScoped()
  @RequirePermission('course:manage')
  @Post('cohorts/:cohortId/completions/:completionId/certificate')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'cohortId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'completionId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Issue a completion certificate (ONLY for a PASSED completion; idempotent) — course:manage',
  })
  @ApiCreatedResponse({ type: IssueCompletionCertificateResultDto })
  async issueCompletionCertificate(
    @Param('cohortId') cohortId: string,
    @Param('completionId') completionId: string,
    @Req() req: ActorRequest,
  ): Promise<IssueCompletionCertificateResultDto> {
    return this.certificates.issue(actorOf(req), cohortId, completionId);
  }
}
