import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,

  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  CreateOrganizationRequestDto,
  CreateOrganizationResponseDto,
  GetOrganizationResponseDto,
  UpdateOrganizationRequestDto,
  UpdateOrganizationResponseDto,
} from './dto/organizations.dto.js';
import { OrganizationsService } from './organizations.service.js';

/** Contract: specs/001-identity-orgs-access/contracts/organizations.md */
@ApiTags('organizations')
@Controller('orgs')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @SelfService()
  @Post()
  @ApiOperation({ summary: 'Create an organization; creator becomes Owner (FR-007)' })
  @ApiCreatedResponse({ type: CreateOrganizationResponseDto })
  async create(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateOrganizationRequestDto,
  ): Promise<CreateOrganizationResponseDto> {
    return this.organizations.create(actor, dto.name);
  }

  @OrgScoped()
  @RequirePermission('org:settings:read')
  @Get(':orgId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Organization profile & settings' })
  @ApiOkResponse({ type: GetOrganizationResponseDto })
  async get(
  ): Promise<GetOrganizationResponseDto> {
    const organization = await this.organizations.get();
    return { organization };
  }

  @OrgScoped()
  @RequirePermission('org:settings:update')
  @Patch(':orgId')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Update organization settings (privileged; audited old/new)' })
  @ApiOkResponse({ type: UpdateOrganizationResponseDto })
  async update(
    @CurrentActor() actor: RequestActor,
    @Body() dto: UpdateOrganizationRequestDto,
  ): Promise<UpdateOrganizationResponseDto> {
    const organization = await this.organizations.update(actor, dto);
    return { organization };
  }
}
