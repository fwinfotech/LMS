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
import {
  CreateInvitationRequestDto,
  CreateInvitationResponseDto,
  InvitationListResponseDto,
  ListInvitationsQueryDto,
} from './dto/invitations.dto.js';
import { InvitationsService } from './invitations.service.js';

/** Contract: specs/001-identity-orgs-access/contracts/invitations.md (org-scoped). */
@ApiTags('invitations')
@Controller('orgs/:orgId/invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @OrgScoped()
  @RequirePermission('invitation:create')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Invite a person by email with exactly one role (FR-018; OWNER/ADMIN roles are Owner-only; supersedes a prior pending invite)',
  })
  @ApiCreatedResponse({ type: CreateInvitationResponseDto })
  async create(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateInvitationRequestDto,
  ): Promise<CreateInvitationResponseDto> {
    return this.invitations.create(actor, dto.email, dto.role);
  }

  @OrgScoped()
  @RequirePermission('invitation:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Invitation history (status/email filters; tenant-scoped by construction)',
  })
  @ApiOkResponse({ type: InvitationListResponseDto })
  async list(@Query() query: ListInvitationsQueryDto): Promise<InvitationListResponseDto> {
    return this.invitations.list(query);
  }

  @OrgScoped()
  @RequirePermission('invitation:revoke')
  @Delete(':invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'invitationId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Revoke a pending invitation (409 INVITATION_NOT_PENDING on terminal states)',
  })
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: RequestActor,
    @Param('invitationId') invitationId: string,
  ): Promise<void> {
    await this.invitations.revoke(actor, invitationId);
  }
}
