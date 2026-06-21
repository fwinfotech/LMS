import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { EmptyResponseDto } from '../auth/dto/auth.dto.js';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  ChangeRoleRequestDto,
  ListMembersQueryDto,
  MemberListResponseDto,
  MembershipResponseDto,
} from './dto/memberships.dto.js';
import { MembershipsService } from './memberships.service.js';

/** Contract: specs/001-identity-orgs-access/contracts/organizations.md (members). */
@ApiTags('members')
@Controller('orgs/:orgId/members')
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @OrgScoped()
  @RequirePermission('member:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Member directory (names, roles, status, MFA)' })
  @ApiOkResponse({ type: MemberListResponseDto })
  async list(
    @Query() query: ListMembersQueryDto,
  ): Promise<MemberListResponseDto> {
    return this.memberships.list(query);
  }

  @OrgScoped()
  @RequirePermission('member:role:update')
  @Patch(':membershipId/role')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'membershipId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Change a member role — effective immediately incl. active sessions (FR-016); Owner/Admin targets need the Owner-only privileged grant',
  })
  @ApiOkResponse({ type: MembershipResponseDto })
  async changeRole(
    @CurrentActor() actor: RequestActor,
    @Param('membershipId') membershipId: string,
    @Body() dto: ChangeRoleRequestDto,
  ): Promise<MembershipResponseDto> {
    const membership = await this.memberships.changeRole(
      actor,
      membershipId,
      dto.role,
    );
    return { membership };
  }

  @OrgScoped()
  @RequirePermission('member:revoke')
  @Delete(':membershipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'membershipId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      "Revoke a membership — target's sessions terminate in-transaction (FR-011)",
  })
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: RequestActor,
    @Param('membershipId') membershipId: string,
  ): Promise<void> {
    await this.memberships.revoke(actor, membershipId);
  }

  @SelfService()
  @OrgScoped()
  @Post('me/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Leave the organization (409 LAST_OWNER for a sole Owner)' })
  @ApiNoContentResponse()
  async leave(
    @CurrentActor() actor: RequestActor,
  ): Promise<void> {
    await this.memberships.leave(actor);
  }

  @OrgScoped()
  @RequirePermission('member:mfa:reset')
  @Post(':membershipId/mfa-reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'membershipId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      "Reset a member's MFA so they can re-enroll (Owner any member; Admin non-privileged only — FR-032)",
  })
  @ApiNoContentResponse()
  async resetMfa(
    @CurrentActor() actor: RequestActor,
    @Param('membershipId') membershipId: string,
  ): Promise<void> {
    await this.memberships.resetMfa(actor, membershipId);
  }

  @OrgScoped()
  @RequirePermission('member:password:force-reset')
  @Post(':membershipId/password-reset')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'membershipId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Force a password reset — reset email dispatched, target sessions revoked',
  })
  @ApiOkResponse({ type: EmptyResponseDto })
  async forcePasswordReset(
    @CurrentActor() actor: RequestActor,
    @Param('membershipId') membershipId: string,
  ): Promise<EmptyResponseDto> {
    await this.memberships.forcePasswordReset(actor, membershipId);
    return {};
  }
}
