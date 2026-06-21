import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { MeetingInvitee, MeetingPasscode } from '@repo/conferencing-db';

import type { ActorRequest, RequestActor } from '../../common/request-actor.js';
import { CORRELATION_ID_HEADER } from '../../correlation-id.middleware.js';
import { OrgScoped } from '../../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../../rbac/require-permission.decorator.js';
import { TenantPrismaService } from '../../rbac/tenant-prisma.service.js';
import {
  CreateBindingDto,
  CreateBindingResponseDto,
  InviteeDto,
  InviteeListDto,
  PasscodeStateDto,
  SetPasscodeDto,
} from './dto/access.dto.js';
import { InviteeBindingService } from './invitee-binding.service.js';
import { type AccessActor, PasscodeService } from './passcode.service.js';

function actorOf(req: ActorRequest): RequestActor {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

function correlationOf(req: ActorRequest): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

function passcodeStateOf(passcode: MeetingPasscode): PasscodeStateDto {
  return {
    id: passcode.id,
    meetingId: passcode.meetingId,
    active: passcode.revokedAt === null,
    rotatedAt: passcode.rotatedAt?.toISOString() ?? null,
    revokedAt: passcode.revokedAt?.toISOString() ?? null,
  };
}

function inviteeOf(invitee: MeetingInvitee): InviteeDto {
  return {
    id: invitee.id,
    label: invitee.label,
    boundJoinLinkId: invitee.boundJoinLinkId,
    revoked: invitee.revokedAt !== null,
  };
}

/**
 * Feature 028 (T12) — the ADMIN meeting-access plane (US1/US2). `@OrgScoped` +
 * `TenantPrismaService` + `@RequirePermission('meeting:update'/'meeting:read')`
 * (Owner/Admin org-wide; a HOST is own-scoped to their own meetings — the
 * occurrences/abuse-report precedent). NO new RBAC permission — passcode + binding
 * writes reuse `meeting:update`, reads reuse `meeting:read`. A foreign :orgId/:meetingId
 * → 404 by construction (tenant isolation). The raw passcode / raw bound link is
 * returned ONCE in the response and never stored in cleartext.
 */
@ApiTags('meeting-access')
@Controller('orgs/:orgId/meetings/:meetingId/access')
export class AccessController {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly passcodes: PasscodeService,
    private readonly bindings: InviteeBindingService,
  ) {}

  private accessActor(req: ActorRequest): AccessActor {
    const actor = actorOf(req);
    return {
      organizationId: this.tenantPrisma.organizationId,
      accountId: actor.accountId,
      hostScopeAccountId: actor.membership?.role === 'HOST' ? actor.accountId : null,
    };
  }

  // --- US1: passcode ---------------------------------------------------------

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post('passcode')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Set or rotate the per-meeting passcode — meeting:update (Owner/Admin org-wide, Host own-scope)',
  })
  @ApiOkResponse({ type: PasscodeStateDto })
  async setPasscode(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetPasscodeDto,
    @Req() req: ActorRequest,
  ): Promise<PasscodeStateDto> {
    const { passcode } = await this.passcodes.setOrRotate(
      this.tenantPrisma.tenant,
      this.accessActor(req),
      meetingId,
      dto.passcode,
      correlationOf(req),
    );
    return passcodeStateOf(passcode);
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Delete('passcode')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke the per-meeting passcode — meeting:update; removes the gate' })
  @ApiOkResponse({ type: PasscodeStateDto })
  async revokePasscode(
    @Param('meetingId') meetingId: string,
    @Req() req: ActorRequest,
  ): Promise<PasscodeStateDto> {
    const passcode = await this.passcodes.revoke(
      this.tenantPrisma.tenant,
      this.accessActor(req),
      meetingId,
      correlationOf(req),
    );
    return passcodeStateOf(passcode);
  }

  // --- US2: link binding -----------------------------------------------------

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post('invitees')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Create an invitee + a bound join link — meeting:update; the URL is returned once (US2)',
  })
  @ApiOkResponse({ type: CreateBindingResponseDto })
  async createBinding(
    @Param('meetingId') meetingId: string,
    @Body() dto: CreateBindingDto,
    @Req() req: ActorRequest,
  ): Promise<CreateBindingResponseDto> {
    const actor = this.accessActor(req);
    const passcodeHash =
      dto.withPasscode === true
        ? await this.passcodes.activeHashFor(this.tenantPrisma.tenant, meetingId)
        : null;
    const { invitee, link, url } = await this.bindings.createBinding(
      this.tenantPrisma.tenant,
      actor,
      {
        meetingId,
        occurrenceId: dto.occurrenceId ?? null,
        label: dto.label,
        role: dto.role,
        passcodeHash,
        reproofRequired: dto.reproofRequired === true,
      },
      correlationOf(req),
    );
    return { inviteeId: invitee.id, joinLinkId: link.id, url, label: invitee.label };
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get('invitees')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the meeting invitees + their binding state — meeting:read' })
  @ApiOkResponse({ type: InviteeListDto })
  async listInvitees(
    @Param('meetingId') meetingId: string,
    @Req() req: ActorRequest,
  ): Promise<InviteeListDto> {
    const actor = this.accessActor(req);
    // HOST own-scope: the meeting must be hosted by the actor (else an empty list — a
    // foreign org is already unreachable through the tenant client). MeetingInvitee has no
    // Meeting relation, so resolve the host scope via a tenant-scoped meeting lookup.
    if (actor.hostScopeAccountId !== null) {
      const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
        where: { id: meetingId, hostAccountId: actor.hostScopeAccountId },
      });
      if (meeting === null) return { invitees: [] };
    }
    const invitees = await this.tenantPrisma.tenant.meetingInvitee.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'asc' },
    });
    return { invitees: invitees.map(inviteeOf) };
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Delete('invitees/:inviteeId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'inviteeId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Revoke an invitee binding — meeting:update; closes it for new redemptions',
  })
  @ApiNoContentResponse()
  async revokeInvitee(
    @Param('inviteeId') inviteeId: string,
    @Req() req: ActorRequest,
  ): Promise<void> {
    await this.bindings.revoke(this.tenantPrisma.tenant, this.accessActor(req), inviteeId);
  }
}
