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
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { OrgRole } from '@repo/shared';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ClinicalService, type ClinicalActorContext } from './clinical.service.js';
import {
  AmendClinicalRecordDto,
  AttachDiagnosisDto,
  ClinicalBodyDto,
  ClinicalRecordDetailDto,
  ClinicalRecordIndexDto,
  ClinicalWriteResultDto,
  CreateClinicalRecordDto,
} from './dto/clinical.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

function clinicalActor(
  req: ActorRequest,
  dtoCorrelationId?: string,
): ClinicalActorContext {
  const actor = actorOf(req);
  const role: OrgRole | null = actor.membership?.role ?? null;
  return {
    accountId: actor.accountId,
    role,
    correlationId: dtoCorrelationId ?? actor.correlationId,
  };
}

/**
 * Feature 035 — the admin tele-therapy clinical-documentation surface (US1–US5). `@OrgScoped` +
 * `@RequirePermission` reuses the consent RBAC permissions (NO new permission): the metadata
 * index / detail reads are consent:read (Owner/Admin/Auditor); authoring (create/amend/code) is
 * consent:manage (Owner/Admin); the DEFAULT-DENY body read is gated at the route by consent:read
 * but enforced at the SERVICE layer (author OR consent:manage — INV-2). There is NO @Public
 * participant plane (clinical records are practitioner-authored). A foreign :orgId resolves to an
 * empty index / NOT_FOUND (tenant isolation, INV-3). Every body access/denial is AUDITED PII-free.
 */
@ApiTags('clinical')
@Controller('orgs/:orgId/clinical-records')
export class ClinicalAdminController {
  constructor(private readonly clinical: ClinicalService) {}

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Author a clinical record + its v1 (screening scored server-side) — consent:manage',
  })
  @ApiCreatedResponse({ type: ClinicalWriteResultDto })
  async create(
    @Param('orgId') _orgId: string,
    @Body() dto: CreateClinicalRecordDto,
    @Req() req: ActorRequest,
  ): Promise<ClinicalWriteResultDto> {
    return this.clinical.create(
      {
        subjectKey: dto.subjectKey,
        recordType: dto.recordType,
        ...(dto.meetingId !== undefined ? { meetingId: dto.meetingId } : {}),
        ...(dto.body !== undefined ? { body: dto.body } : {}),
        ...(dto.instrumentId !== undefined ? { instrumentId: dto.instrumentId } : {}),
        ...(dto.answers !== undefined ? { answers: dto.answers } : {}),
        ...(dto.icd10Codes !== undefined ? { icd10Codes: dto.icd10Codes } : {}),
      },
      clinicalActor(req, dto.correlationId),
    );
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post(':recordId/amendments')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Amend a clinical record (APPEND a new version; the original is retained) — consent:manage',
  })
  @ApiCreatedResponse({ type: ClinicalWriteResultDto })
  async amend(
    @Param('orgId') _orgId: string,
    @Param('recordId') recordId: string,
    @Body() dto: AmendClinicalRecordDto,
    @Req() req: ActorRequest,
  ): Promise<ClinicalWriteResultDto> {
    return this.clinical.amend(
      recordId,
      {
        body: dto.body,
        amendmentReason: dto.amendmentReason,
        ...(dto.instrumentId !== undefined ? { instrumentId: dto.instrumentId } : {}),
        ...(dto.answers !== undefined ? { answers: dto.answers } : {}),
        ...(dto.icd10Codes !== undefined ? { icd10Codes: dto.icd10Codes } : {}),
      },
      clinicalActor(req, dto.correlationId),
    );
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post(':recordId/diagnoses')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Attach validated ICD-10 codes to a record (a code outside the catalog → 422) — consent:manage',
  })
  @ApiCreatedResponse({ type: ClinicalWriteResultDto })
  async attachDiagnosis(
    @Param('orgId') _orgId: string,
    @Param('recordId') recordId: string,
    @Body() dto: AttachDiagnosisDto,
    @Req() req: ActorRequest,
  ): Promise<ClinicalWriteResultDto> {
    return this.clinical.attachDiagnosis(
      recordId,
      dto.icd10Codes,
      clinicalActor(req, dto.correlationId),
    );
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'subjectKey', required: false, type: String })
  @ApiQuery({ name: 'meetingId', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOperation({ summary: 'The clinical-record index (metadata only, NO body) — consent:read' })
  @ApiOkResponse({ type: ClinicalRecordIndexDto })
  async index(
    @Param('orgId') _orgId: string,
    @Query('subjectKey') subjectKey?: string,
    @Query('meetingId') meetingId?: string,
    @Query('limit') limit?: string,
  ): Promise<ClinicalRecordIndexDto> {
    return this.clinical.readRecordIndex({
      ...(subjectKey !== undefined ? { subjectKey } : {}),
      ...(meetingId !== undefined ? { meetingId } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get(':recordId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'A record\'s metadata + its version chain (NO body) — consent:read' })
  @ApiOkResponse({ type: ClinicalRecordDetailDto })
  async detail(
    @Param('orgId') _orgId: string,
    @Param('recordId') recordId: string,
  ): Promise<ClinicalRecordDetailDto> {
    return this.clinical.readRecordDetail(recordId);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get(':recordId/body')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'versionId', required: false, type: String })
  @ApiOperation({
    summary:
      'Read a record body (DEFAULT-DENY: author OR Owner/Admin; AUDITED) — consent:read (service-gated)',
  })
  @ApiOkResponse({ type: ClinicalBodyDto })
  async readBody(
    @Param('orgId') _orgId: string,
    @Param('recordId') recordId: string,
    @Req() req: ActorRequest,
    @Query('versionId') versionId?: string,
  ): Promise<ClinicalBodyDto> {
    return this.clinical.readVersionBody(
      recordId,
      versionId,
      clinicalActor(req),
    );
  }
}
