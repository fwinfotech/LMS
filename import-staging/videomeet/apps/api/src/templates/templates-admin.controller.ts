import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { TemplatesAdminService } from './templates-admin.service.js';
import {
  CloneTemplateDto,
  CreateTemplateDto,
  TemplateDetailDto,
  TemplateListDto,
  UpdateTemplateDto,
  type TemplateStatusDto,
  type TemplateVerticalDto,
} from './dto/templates.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * T024/T052 — the admin catalog surface (`@OrgScoped` + `TenantPrismaService` +
 * `@RequirePermission`). Read = template:read (Owner/Admin/Auditor, non-mutating);
 * manage = template:manage (Owner/Admin). The picker list (selectable) is a separate
 * route gated by meeting:create (so a Host who may create a meeting may list
 * selectable templates — C7). A non-permitted caller → 403 PERMISSION_DENIED +
 * access.denied (the RBAC guard); a foreign :orgId/:id → 404 (tenant isolation,
 * indistinguishable from nonexistent — FR-025/SC-013).
 */
@ApiTags('templates')
@Controller('orgs/:orgId/templates')
export class TemplatesAdminController {
  constructor(private readonly admin: TemplatesAdminService) {}

  /** The picker list — ACTIVE-only summaries for whoever may create a meeting (C7). */
  @OrgScoped()
  @RequirePermission('meeting:create')
  @Get('selectable')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'vertical', required: false, type: 'string' })
  @ApiOperation({ summary: 'List selectable templates (ACTIVE-only) for the picker — meeting:create' })
  @ApiOkResponse({ type: TemplateListDto })
  async listSelectable(
    @Query('vertical') vertical?: string,
  ): Promise<TemplateListDto> {
    const templates = await this.admin.list({
      selectable: 'true',
      ...(vertical !== undefined ? { vertical: vertical as TemplateVerticalDto } : {}),
    });
    return { templates };
  }

  @OrgScoped()
  @RequirePermission('template:read')
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, type: 'string' })
  @ApiQuery({ name: 'vertical', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the org template catalog — template:read' })
  @ApiOkResponse({ type: TemplateListDto })
  async list(
    @Query('status') status?: string,
    @Query('vertical') vertical?: string,
  ): Promise<TemplateListDto> {
    const templates = await this.admin.list({
      ...(status !== undefined ? { status: status as TemplateStatusDto } : {}),
      ...(vertical !== undefined ? { vertical: vertical as TemplateVerticalDto } : {}),
    });
    return { templates };
  }

  @OrgScoped()
  @RequirePermission('template:read')
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one template incl. the full config — template:read' })
  @ApiOkResponse({ type: TemplateDetailDto })
  async get(@Param('id') id: string): Promise<TemplateDetailDto> {
    return this.admin.get(id);
  }

  @OrgScoped()
  @RequirePermission('template:manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a template (validate-on-write 422) — template:manage' })
  @ApiCreatedResponse({ type: TemplateDetailDto })
  async create(
    @Body() dto: CreateTemplateDto,
    @Req() req: ActorRequest,
  ): Promise<TemplateDetailDto> {
    return this.admin.create(actorOf(req), dto);
  }

  @OrgScoped()
  @RequirePermission('template:manage')
  @Post(':id/clone')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Clone a template — template:manage' })
  @ApiCreatedResponse({ type: TemplateDetailDto })
  async clone(
    @Param('id') id: string,
    @Body() dto: CloneTemplateDto,
    @Req() req: ActorRequest,
  ): Promise<TemplateDetailDto> {
    return this.admin.clone(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('template:manage')
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Edit a template within the schema (validate-on-write 422) — template:manage' })
  @ApiOkResponse({ type: TemplateDetailDto })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
    @Req() req: ActorRequest,
  ): Promise<TemplateDetailDto> {
    return this.admin.update(actorOf(req), id, dto);
  }

  @OrgScoped()
  @RequirePermission('template:manage')
  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Archive a template (idempotent) — template:manage' })
  @ApiOkResponse({ type: TemplateDetailDto })
  async archive(
    @Param('id') id: string,
    @Req() req: ActorRequest,
  ): Promise<TemplateDetailDto> {
    return this.admin.archive(actorOf(req), id);
  }
}
