import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../../common/request-actor.js';
import { OrgScoped } from '../../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../../rbac/require-permission.decorator.js';
import { CredentialsService } from './credentials.service.js';
import {
  CredentialItemDto,
  CredentialListDto,
  IssueCredentialDto,
  IssuedCredentialDto,
  ListCredentialsQueryDto,
  SetScopeDto,
} from '../dto/credentials.dto.js';

/**
 * T020 — the machine-credential surface (feature 019, US4; contracts/credentials.md).
 * issue/rotate/revoke/scope are mutating + privileged (MFA-gated); list is a read.
 * Org-scoped (foreign org → 404 via the tenant guard); a non-Owner/Admin → 403
 * (recorded access.denied by the PermissionsGuard).
 */
@ApiTags('integrations')
@Controller('orgs/:orgId/integrations/credentials')
export class CredentialsController {
  constructor(private readonly service: CredentialsService) {}

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue a machine credential (secret shown once, audited, MFA-gated)' })
  @ApiCreatedResponse({ type: IssuedCredentialDto })
  async issue(
    @Param('orgId') orgId: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: IssueCredentialDto,
  ): Promise<IssuedCredentialDto> {
    return this.service.issue(orgId, dto, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List machine credentials (cursor-paged, never the secret)' })
  @ApiOkResponse({ type: CredentialListDto })
  async list(
    @Param('orgId') orgId: string,
    @Query() query: ListCredentialsQueryDto,
  ): Promise<CredentialListDto> {
    return this.service.list(orgId, query);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/rotate')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Rotate a credential (old secret stops working; new shown once)' })
  @ApiOkResponse({ type: IssuedCredentialDto })
  async rotate(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<IssuedCredentialDto> {
    return this.service.rotate(orgId, id, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Post(':id/revoke')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a credential (immediate default-deny; idempotent)' })
  @ApiOkResponse({ type: CredentialItemDto })
  async revoke(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
  ): Promise<CredentialItemDto> {
    return this.service.revoke(orgId, id, actor);
  }

  @OrgScoped()
  @RequirePermission('integration:manage')
  @Patch(':id/scope')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Narrow a credential scope within bounds (no escalation)' })
  @ApiOkResponse({ type: CredentialItemDto })
  async setScope(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @CurrentActor() actor: RequestActor,
    @Body() dto: SetScopeDto,
  ): Promise<CredentialItemDto> {
    return this.service.setScope(orgId, id, dto, actor);
  }
}
