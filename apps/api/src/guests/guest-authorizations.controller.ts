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
  CreateGuestAuthorizationRequestDto,
  CreateGuestAuthorizationResponseDto,
  GuestIdentityListResponseDto,
  ListGuestIdentitiesQueryDto,
} from './dto/guests.dto.js';
import { GuestsService } from './guests.service.js';

/** Contract: specs/001-identity-orgs-access/contracts/guests.md (org-scoped). */
@ApiTags('guests')
@Controller('orgs/:orgId')
export class GuestAuthorizationsController {
  constructor(private readonly guests: GuestsService) {}

  @OrgScoped()
  @RequirePermission('guest_authorization:create')
  @Post('guest-authorizations')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue a guest join authorization + signed join token (research R3)' })
  @ApiCreatedResponse({ type: CreateGuestAuthorizationResponseDto })
  async create(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateGuestAuthorizationRequestDto,
  ): Promise<CreateGuestAuthorizationResponseDto> {
    return this.guests.createAuthorization(
      actor,
      dto.meetingRef,
      new Date(dto.expiresAt),
    );
  }

  @OrgScoped()
  @RequirePermission('guest_authorization:revoke')
  @Delete('guest-authorizations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a join authorization (e.g. meeting cancelled — US3-AS4)' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: RequestActor,
    @Param('id') id: string,
  ): Promise<void> {
    await this.guests.revokeAuthorization(actor, id);
  }

  @OrgScoped()
  @RequirePermission('guest_identity:read')
  @Get('guest-identities')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Guest identities & attribution records (Hosts: own meetings only — FR-015)' })
  @ApiOkResponse({ type: GuestIdentityListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Query() query: ListGuestIdentitiesQueryDto,
  ): Promise<GuestIdentityListResponseDto> {
    return this.guests.listIdentities(actor, query);
  }
}
