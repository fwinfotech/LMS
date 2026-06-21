import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { SsoConnectionsService } from './sso-connections.service.js';
import {
  CreateSsoConnectionDto,
  IssuedScimTokenDto,
  SetGroupMappingDto,
  SsoConnectionDetailDto,
  SsoConnectionDto,
  SsoGroupMappingDto,
  UpdateSsoConnectionDto,
} from './dto/sso.dto.js';

/**
 * T016 (feature 032) — the admin SSO/SCIM config surface (US4). @OrgScoped + REUSED
 * integration:read / integration:manage (ZERO RBAC matrix churn — the no-new-permission
 * decision). Mutating writes are Owner/Admin (MFA-gated by the matrix); reads are
 * integration:read (Owner/Admin + Auditor). Foreign org → 404 (tenant guard); a non-
 * privileged member → 403 (recorded access.denied by the PermissionsGuard) — default-deny.
 */
@ApiTags('sso')
@Controller('orgs/:orgId/sso/connections')
export class SsoConfigController {
  constructor(private readonly service: SsoConnectionsService) {}

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create a domain-bound SSO connection (Owner/Admin, MFA-gated)' })
  @ApiCreatedResponse({ type: SsoConnectionDto })
  async create(
    @Param('orgId') orgId: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateSsoConnectionDto,
  ): Promise<SsoConnectionDto> {
    return this.service.create(orgId, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org SSO connections (never the SCIM secret)' })
  @ApiOkResponse({ type: SsoConnectionDto, isArray: true })
  async list(@Param('orgId') orgId: string): Promise<SsoConnectionDto[]> {
    return this.service.list(orgId);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get a connection + its group→role mappings' })
  @ApiOkResponse({ type: SsoConnectionDetailDto })
  async get(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
  ): Promise<SsoConnectionDetailDto> {
    return this.service.get(orgId, id);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Patch(':id')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update a connection default role / IdP config' })
  @ApiOkResponse({ type: SsoConnectionDto })
  async update(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: UpdateSsoConnectionDto,
  ): Promise<SsoConnectionDto> {
    return this.service.update(orgId, id, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/disable')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Disable a connection (releases the domain; JIT + SCIM default-deny)' })
  @ApiOkResponse({ type: SsoConnectionDto })
  async disable(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<SsoConnectionDto> {
    return this.service.disable(orgId, id, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/scim-token')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue/rotate the per-connection SCIM bearer (shown once, MFA-gated)' })
  @ApiOkResponse({ type: IssuedScimTokenDto })
  async issueScimToken(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<IssuedScimTokenDto> {
    return this.service.issueScimToken(orgId, id, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Put(':id/mappings')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set a group→role mapping (idempotent; OWNER rejected)' })
  @ApiOkResponse({ type: SsoGroupMappingDto })
  async setMapping(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: SetGroupMappingDto,
  ): Promise<SsoGroupMappingDto> {
    return this.service.setGroupMapping(orgId, id, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Delete(':id/mappings/:idpGroup')
  @HttpCode(204)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'idpGroup', type: 'string' })
  @ApiNoContentResponse()
  @ApiOperation({ summary: 'Delete a group→role mapping (idempotent)' })
  async deleteMapping(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Param('idpGroup') idpGroup: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<void> {
    await this.service.deleteGroupMapping(orgId, id, idpGroup, actor);
  }
}
