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
import { LegalAgreementAdminService } from './legal-agreement-admin.service.js';
import {
  AcceptLegalAgreementDto,
  CreateLegalAgreementDto,
  LegalAgreementDetailDto,
  LegalAgreementListDto,
  ListLegalAgreementsQueryDto,
  PublishLegalAgreementVersionDto,
} from './dto/legal-agreement.dto.js';
import {
  ExportLegalAcceptancesQueryDto,
  LegalAgreementAcceptanceItemDto,
  LegalAgreementAcceptanceListDto,
} from './dto/legal-agreement-evidence.dto.js';
import { legalAcceptancesToCsv } from './legal-agreement-export.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error(
      'actor missing on an @OrgScoped route — guard chain misconfigured',
    );
  }
  return actor;
}

/**
 * Feature 026 — the admin legal-agreement plane (`@OrgScoped` + `TenantPrismaService` +
 * `@RequirePermission`). Read = legal:read (Owner/Admin/Auditor, non-mutating); manage =
 * legal:manage (Owner/Admin, MFA-gated). Author/list/get/version/retire/accept; acceptances
 * view+export (read-only). A non-permitted caller → 403; a foreign :orgId/:id → 404 (tenant
 * isolation, indistinguishable from nonexistent — SC-005).
 */
@ApiTags('legal')
@Controller('orgs/:orgId')
export class LegalAgreementAdminController {
  constructor(private readonly admin: LegalAgreementAdminService) {}

  @OrgScoped()
  @RequirePermission('legal:manage')
  @Post('legal-agreements')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Author a legal agreement (+ its v1) — legal:manage' })
  @ApiCreatedResponse({ type: LegalAgreementDetailDto })
  async create(
    @Body() dto: CreateLegalAgreementDto,
    @Req() req: ActorRequest,
  ): Promise<LegalAgreementDetailDto> {
    return this.admin.create(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('legal:read')
  @Get('legal-agreements')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'agreementType', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the org legal-agreement catalog — legal:read' })
  @ApiOkResponse({ type: LegalAgreementListDto })
  async list(
    @Query() query: ListLegalAgreementsQueryDto,
  ): Promise<LegalAgreementListDto> {
    return this.admin.list(query);
  }

  @OrgScoped()
  @RequirePermission('legal:read')
  @Get('legal-agreements/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one agreement + all versions — legal:read' })
  @ApiOkResponse({ type: LegalAgreementDetailDto })
  async get(@Param('id') id: string): Promise<LegalAgreementDetailDto> {
    return this.admin.get(id);
  }

  @OrgScoped()
  @RequirePermission('legal:manage')
  @Post('legal-agreements/:id/versions')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Publish a new version (monotonic) — legal:manage' })
  @ApiCreatedResponse({ type: LegalAgreementDetailDto })
  async publishVersion(
    @Param('id') id: string,
    @Body() dto: PublishLegalAgreementVersionDto,
    @Req() req: ActorRequest,
  ): Promise<LegalAgreementDetailDto> {
    return this.admin.publishVersion(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('legal:manage')
  @Post('legal-agreements/:id/retire')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Retire an agreement (idempotent) — legal:manage' })
  @ApiOkResponse({ type: LegalAgreementDetailDto })
  async retire(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<LegalAgreementDetailDto> {
    return this.admin.retire(actorOf(req), id);
  }

  @OrgScoped()
  @RequirePermission('legal:manage')
  @Post('legal-agreements/:id/accept')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Record the org acceptance of the currently-effective version (append-only, version-pinned) — legal:manage',
  })
  @ApiCreatedResponse({ type: LegalAgreementAcceptanceItemDto })
  async accept(
    @Param('id') id: string,
    @Body() dto: AcceptLegalAgreementDto,
    @Req() req: ActorRequest,
  ): Promise<LegalAgreementAcceptanceItemDto> {
    return this.admin.accept(actorOf(req), id, dto);
  }

  // --- acceptances (evidence, read-only) -------------------------------------

  @OrgScoped()
  @RequirePermission('legal:read')
  @Get('legal-agreements/:id/acceptances')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Acceptances (newest-first) — legal:read' })
  @ApiOkResponse({ type: LegalAgreementAcceptanceListDto })
  async acceptances(
    @Param('id') id: string,
  ): Promise<LegalAgreementAcceptanceListDto> {
    return this.admin.acceptances(id);
  }

  @OrgScoped()
  @RequirePermission('legal:read')
  @Get('legal-agreements/:id/acceptances/export')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'format',
    required: false,
    type: 'string',
    enum: ['json', 'csv'],
  })
  @ApiOperation({
    summary: 'Export acceptances (CSV/JSON) — legal:read, read-only',
  })
  @ApiOkResponse({ type: LegalAgreementAcceptanceListDto })
  async exportAcceptances(
    @Param('id') id: string,
    @Query() query: ExportLegalAcceptancesQueryDto,
  ): Promise<LegalAgreementAcceptanceListDto | string> {
    const { agreementKey, items } = await this.admin.acceptancesForExport(id);
    if (query.format === 'csv') {
      return legalAcceptancesToCsv(agreementKey, items);
    }
    return { items };
  }
}
