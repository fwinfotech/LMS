import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CrisisAdminService } from './crisis-admin.service.js';
import { CrisisEscalationService } from './crisis-escalation.service.js';
import {
  CrisisEventResultDto,
  CrisisRegisterDto,
  EscalateDto,
} from './dto/crisis.dto.js';

function actorOf(req: ActorRequest): NonNullable<ActorRequest['actor']> {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/**
 * Feature 031 — the admin crisis safety register (US4). `@OrgScoped` + `@RequirePermission` reuses
 * the consent RBAC permissions (NO new permission): read = consent:read (Owner/Admin/Auditor); the
 * admin-on-behalf escalation = consent:manage (Owner/Admin). A non-permitted caller → 403; a foreign
 * :orgId/:meetingId resolves to an empty register / 404 (tenant isolation — the service reads via the
 * raw client scoped by the path :orgId, which the guard already proved the actor belongs to). PII-FREE
 * (ids / subjectKey / kind / severity / timestamps only — NEVER the note / location / phone).
 */
@ApiTags('crisis')
@Controller('orgs/:orgId')
export class CrisisAdminController {
  constructor(
    private readonly admin: CrisisAdminService,
    private readonly escalation: CrisisEscalationService,
  ) {}

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('crisis-events')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'The org crisis safety register (newest-first) — consent:read' })
  @ApiOkResponse({ type: CrisisRegisterDto })
  async listForOrg(@Param('orgId') orgId: string): Promise<CrisisRegisterDto> {
    return this.admin.listForOrg(orgId);
  }

  @OrgScoped()
  @RequirePermission('consent:read')
  @Get('meetings/:meetingId/crisis-events')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "A meeting's crisis events (newest-first) — consent:read" })
  @ApiOkResponse({ type: CrisisRegisterDto })
  async listForMeeting(
    @Param('orgId') orgId: string,
    @Param('meetingId') meetingId: string,
  ): Promise<CrisisRegisterDto> {
    return this.admin.listForMeeting(orgId, meetingId);
  }

  @OrgScoped()
  @RequirePermission('consent:manage')
  @Post('meetings/:meetingId/crisis-events')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Record a crisis escalation on behalf (append-only) — consent:manage',
  })
  @ApiCreatedResponse({ type: CrisisEventResultDto })
  async escalate(
    @Param('orgId') orgId: string,
    @Param('meetingId') meetingId: string,
    @Body() dto: EscalateDto,
    @Req() req: ActorRequest,
  ): Promise<CrisisEventResultDto> {
    const actor = actorOf(req);
    return this.escalation.escalateFromAdmin({
      organizationId: orgId,
      meetingId,
      actorAccountId: actor.accountId,
      escalationKind: dto.escalationKind,
      severity: dto.severity,
      ...(dto.subjectKey !== undefined ? { subjectKey: dto.subjectKey } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
      ...(dto.idempotencyKey !== undefined ? { idempotencyKey: dto.idempotencyKey } : {}),
      ...(dto.correlationId !== undefined ? { correlationId: dto.correlationId } : {}),
    });
  }
}
