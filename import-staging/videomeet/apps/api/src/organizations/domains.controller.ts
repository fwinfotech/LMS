import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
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
import {
  AddDomainRequestDto,
  AddDomainResponseDto,
  DomainListResponseDto,
} from './dto/organizations.dto.js';
import { OrganizationsService } from './organizations.service.js';

/** T082 — domain restrictions (contracts/organizations.md, FR-024..FR-026). */
@ApiTags('organizations')
@Controller('orgs/:orgId/domains')
export class DomainsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @OrgScoped()
  @RequirePermission('org:settings:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List allowed email domains' })
  @ApiOkResponse({ type: DomainListResponseDto })
  async list(
  ): Promise<DomainListResponseDto> {
    return { items: await this.organizations.listDomains() };
  }

  @OrgScoped()
  @RequirePermission('org:domains:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Add an allowed domain (privileged; exact label — FR-025)' })
  @ApiCreatedResponse({ type: AddDomainResponseDto })
  async add(
    @CurrentActor() actor: RequestActor,
    @Body() dto: AddDomainRequestDto,
  ): Promise<AddDomainResponseDto> {
    const domain = await this.organizations.addDomain(actor, dto.domain);
    return { domain };
  }

  @OrgScoped()
  @RequirePermission('org:domains:manage')
  @Delete(':domain')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'domain', type: 'string' })
  @ApiOperation({ summary: 'Remove an allowed domain (privileged; audited old/new)' })
  @ApiNoContentResponse()
  async remove(
    @CurrentActor() actor: RequestActor,
    @Param('domain') domain: string,
  ): Promise<void> {
    await this.organizations.removeDomain(actor, domain);
  }
}
