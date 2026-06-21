import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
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
import { DelegationsService } from './delegations.service.js';
import {
  CreateDelegationRequestDto,
  CreateDelegationResponseDto,
  DelegationListResponseDto,
  ListDelegationsQueryDto,
} from './dto/delegations.dto.js';

/** Contract: specs/002-meetings-scheduling/contracts/delegations.md (org-scoped). */
@ApiTags('delegations')
@Controller('orgs/:orgId/delegations')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @OrgScoped()
  @RequirePermission('meeting:delegate:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Grant an Assistant delegation to schedule for a host (privileged, MFA-gated)',
  })
  @ApiCreatedResponse({ type: CreateDelegationResponseDto })
  async grant(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateDelegationRequestDto,
  ): Promise<CreateDelegationResponseDto> {
    const delegation = await this.delegations.grant(actor, dto);
    return { delegation };
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List delegations (Owner/Admin org-wide; others self-scoped)' })
  @ApiOkResponse({ type: DelegationListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Query() query: ListDelegationsQueryDto,
  ): Promise<DelegationListResponseDto> {
    return this.delegations.list(actor, query);
  }

  @OrgScoped()
  @RequirePermission('meeting:delegate:manage')
  @Delete(':delegationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'delegationId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a delegation (409 if already revoked)' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: RequestActor,
    @Param('delegationId') delegationId: string,
  ): Promise<void> {
    await this.delegations.revoke(actor, delegationId);
  }
}
