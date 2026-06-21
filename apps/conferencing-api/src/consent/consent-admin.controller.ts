import {
  Body,
  Controller,
  Get,
  Header,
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
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ConsentAdminService } from './consent-admin.service.js';
import { acceptancesToCsv } from './consent-export.js';
import { ConsentMinorService } from './consent-minor.service.js';
import { ConsentDecisionResultDto } from './dto/consent-decision.dto.js';
import {
  ConsentAcceptanceListDto,
  ExportAcceptancesQueryDto,
  ListAcceptancesQueryDto,
} from './dto/consent-evidence.dto.js';
import {
  CompleteGuardianVerificationDto,
  DeclareSubjectAgeDto,
  GuardianVerificationDto,
  StartGuardianVerificationDto,
  SubjectAgeProfileDto,
} from './dto/consent-minor.dto.js';
import {
  ConsentPolicyDetailDto,
  ConsentPolicyListDto,
  CreateConsentPolicyDto,
  ListConsentPoliciesQueryDto,
  PublishConsentVersionDto,
} from './dto/consent-policy.dto.js';
import {
  AdminWithdrawConsentDto,
  ConsentErasureRequestDto,
  ErasureRequestResultDto,
} from './dto/consent-withdrawal.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * T035/T042/T058 — the admin policy plane (`@OrgScoped` + `TenantPrismaService` +
 * `@RequirePermission`). Read = consent:read (Owner/Admin/Auditor, non-mutating); manage =
 * consent:manage (Owner/Admin, MFA-gated). Author/list/get/version/retire; acceptances
 * view+export (read-only); Admin-on-behalf withdrawal + erasure request (manage). A
 * non-permitted caller → 403; a foreign :orgId/:id → 404 (tenant isolation,
 * indistinguishable from nonexistent — SC-007).
 */
@ApiTags('consent')
@Controller('orgs/:orgId')
export class ConsentAdminController {
  constructor(
    private readonly admin: ConsentAdminService,
    private readonly minor: ConsentMinorService,
  ) {}

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-policies')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Author a consent policy (+ its v1) — consent:manage' })
  @ApiCreatedResponse({ type: ConsentPolicyDetailDto })
  async create(
    @Body() dto: CreateConsentPolicyDto,
    @Req() req: ActorRequest,
  ): Promise<ConsentPolicyDetailDto> {
    return this.admin.create(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('consent-policies')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'vertical', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the org consent-policy catalog — consent:read' })
  @ApiOkResponse({ type: ConsentPolicyListDto })
  async list(@Query() query: ListConsentPoliciesQueryDto): Promise<ConsentPolicyListDto> {
    return this.admin.list(query);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('consent-policies/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one policy + all versions — consent:read' })
  @ApiOkResponse({ type: ConsentPolicyDetailDto })
  async get(@Param('id') id: string): Promise<ConsentPolicyDetailDto> {
    return this.admin.get(id);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-policies/:id/versions')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Publish a new version (monotonic) — consent:manage' })
  @ApiCreatedResponse({ type: ConsentPolicyDetailDto })
  async publishVersion(
    @Param('id') id: string,
    @Body() dto: PublishConsentVersionDto,
    @Req() req: ActorRequest,
  ): Promise<ConsentPolicyDetailDto> {
    return this.admin.publishVersion(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-policies/:id/retire')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Retire a policy (idempotent) — consent:manage' })
  @ApiOkResponse({ type: ConsentPolicyDetailDto })
  async retire(@Param('id') id: string, @Req() req: ActorRequest): Promise<ConsentPolicyDetailDto> {
    return this.admin.retire(actorOf(req), id);
  }

  // --- acceptances (US3, read-only) ------------------------------------------

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('consent-policies/:id/acceptances')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'version', required: false, type: 'integer' })
  @ApiQuery({ name: 'decision', required: false, type: 'string' })
  @ApiQuery({ name: 'subjectKey', required: false, type: 'string' })
  @ApiOperation({ summary: 'Acceptances by version (newest-first) — consent:read' })
  @ApiOkResponse({ type: ConsentAcceptanceListDto })
  async acceptances(
    @Param('id') id: string,
    @Query() query: ListAcceptancesQueryDto,
  ): Promise<ConsentAcceptanceListDto> {
    return this.admin.acceptances(id, query);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('consent-policies/:id/acceptances/export')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'format', required: false, type: 'string', enum: ['json', 'csv'] })
  @ApiOperation({ summary: 'Export acceptances (CSV/JSON) — consent:read, read-only' })
  @ApiOkResponse({ type: ConsentAcceptanceListDto })
  async exportAcceptances(
    @Param('id') id: string,
    @Query() query: ExportAcceptancesQueryDto,
  ): Promise<ConsentAcceptanceListDto | string> {
    const { policyKey, items } = await this.admin.acceptancesForExport(id);
    if (query.format === 'csv') {
      return acceptancesToCsv(policyKey, items);
    }
    return { items, nextCursor: null };
  }

  // --- Admin-on-behalf withdrawal + erasure (US4, manage) --------------------

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-policies/:id/withdrawals')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Withdraw on behalf (verified request) — consent:manage' })
  @ApiOkResponse({ type: ConsentDecisionResultDto })
  async withdrawOnBehalf(
    @Param('id') id: string,
    @Body() dto: AdminWithdrawConsentDto,
    @Req() req: ActorRequest,
  ): Promise<ConsentDecisionResultDto> {
    return this.admin.withdrawOnBehalf(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-erasure-requests')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Record a data-principal erasure request (routed to 014/010 seam) — consent:manage',
  })
  @ApiCreatedResponse({ type: ErasureRequestResultDto })
  async recordErasureRequest(
    @Body() dto: ConsentErasureRequestDto,
    @Req() req: ActorRequest,
  ): Promise<ErasureRequestResultDto> {
    return this.admin.recordErasureRequest(actorOf(req), dto);
  }

  // --- Feature 023 — verifiable parental consent + age-gating (DPDP s.9, manage) ----------

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-subject-age')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "Declare a subject's age band (idempotent upsert) — consent:manage" })
  @ApiOkResponse({ type: SubjectAgeProfileDto })
  async declareSubjectAge(
    @Body() dto: DeclareSubjectAgeDto,
    @Req() req: ActorRequest,
  ): Promise<SubjectAgeProfileDto> {
    return this.minor.declareSubjectAge(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('consent-policies/:id/guardian-verifications')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Start a guardian-consent ceremony (PENDING, version-pinned) — consent:manage',
  })
  @ApiCreatedResponse({ type: GuardianVerificationDto })
  async startGuardianVerification(
    @Param('id') id: string,
    @Body() dto: StartGuardianVerificationDto,
    @Req() req: ActorRequest,
  ): Promise<GuardianVerificationDto> {
    return this.minor.startGuardianVerification(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('guardian-verifications/:id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Complete a guardian ceremony (PENDING → VERIFIED|REJECTED, idempotent) — consent:manage',
  })
  @ApiOkResponse({ type: GuardianVerificationDto })
  async completeGuardianVerification(
    @Param('id') id: string,
    @Body() dto: CompleteGuardianVerificationDto,
    @Req() req: ActorRequest,
  ): Promise<GuardianVerificationDto> {
    return this.minor.completeGuardianVerification(actorOf(req), id, dto);
  }
}
