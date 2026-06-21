import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  CreateMatterDto,
  CreateMatterLinkDto,
  ListMattersQueryDto,
  MatterDto,
  MatterLinkDto,
  MatterLinkListDto,
  MatterListDto,
  UpdateMatterDto,
} from './dto/matter.dto.js';
import { MattersService } from './matters.service.js';

/**
 * Feature 036 (T015) — the matter aggregate + links surface (US1). GET reads (matter:read);
 * POST/PATCH/DELETE mutate (matter:manage; mutating + privileged → MFA). Foreign org/id → 404;
 * double-close → 409; non-Owner/Admin → 403 (recorded). All @OrgScoped (no @Public plane).
 */
@ApiTags('matters')
@Controller('orgs/:orgId/matters')
export class MattersController {
  constructor(private readonly service: MattersService) {}

  @OrgScoped()
  @RequirePermission('matter:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org matters (filterable, cursor-paged)' })
  @ApiOkResponse({ type: MatterListDto })
  async list(@Query() query: ListMattersQueryDto): Promise<MatterListDto> {
    return this.service.list(query);
  }

  @OrgScoped()
  @RequirePermission('matter:read')
  @Get(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one matter' })
  @ApiOkResponse({ type: MatterDto })
  async get(@Param('id') id: string): Promise<MatterDto> {
    return this.service.get(id);
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a matter (idempotent on caseNumber; gap-free reference; MFA-gated)' })
  @ApiCreatedResponse({ type: MatterDto })
  async create(
    @Req() request: ActorRequest,
    @Body() dto: CreateMatterDto,
  ): Promise<MatterDto> {
    return this.service.create(dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Patch(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update a matter (audited, MFA-gated)' })
  @ApiOkResponse({ type: MatterDto })
  async update(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: UpdateMatterDto,
  ): Promise<MatterDto> {
    return this.service.update(id, dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post(':id/close')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Close a matter (409 if already closed; audited, MFA-gated)' })
  @ApiOkResponse({ type: MatterDto })
  async close(
    @Req() request: ActorRequest,
    @Param('id') id: string,
  ): Promise<MatterDto> {
    return this.service.close(id, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('matter:read')
  @Get(':id/links')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a matter's links" })
  @ApiOkResponse({ type: MatterLinkListDto })
  async listLinks(@Param('id') id: string): Promise<MatterLinkListDto> {
    return this.service.listLinks(id);
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post(':id/links')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Link a meeting/recording/file/session to a matter (verified, idempotent, MFA-gated)' })
  @ApiCreatedResponse({ type: MatterLinkDto })
  async addLink(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: CreateMatterLinkDto,
  ): Promise<MatterLinkDto> {
    return this.service.addLink(id, dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Delete(':id/links/:linkId')
  @HttpCode(204)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'linkId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Remove a link from a matter (audited, MFA-gated)' })
  @ApiNoContentResponse()
  async removeLink(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ): Promise<void> {
    await this.service.removeLink(id, linkId, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('matter write reached without an authenticated account');
  }
  return accountId;
}
