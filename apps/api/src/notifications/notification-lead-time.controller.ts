import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import {
  ReminderLeadTimeDto,
  UpdateReminderLeadTimeDto,
} from './dto/notification-lead-time.dto.js';
import { NotificationLeadTimeService } from './notification-lead-time.service.js';

/**
 * T039 — the org reminder lead-time surface (US3; contracts/lead-times.md). GET on
 * `notification:read`; PUT on `notification:manage` (mutating + privileged →
 * MFA-gated). Writes the EXISTING OrgMeetingDefaults.reminderOffsetsMinutes column
 * (one source of truth with 002).
 */
@ApiTags('notifications')
@Controller('orgs/:orgId/notifications/lead-times')
export class NotificationLeadTimeController {
  constructor(private readonly service: NotificationLeadTimeService) {}

  @OrgScoped()
  @RequirePermission('notification:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the org reminder lead-time set (+ vertical default + bounds)' })
  @ApiOkResponse({ type: ReminderLeadTimeDto })
  async get(): Promise<ReminderLeadTimeDto> {
    return this.service.get();
  }

  @OrgScoped()
  @RequirePermission('notification:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set the org reminder lead-time set (audited, MFA-gated)' })
  @ApiOkResponse({ type: ReminderLeadTimeDto })
  async update(
    @Req() request: ActorRequest,
    @Body() dto: UpdateReminderLeadTimeDto,
  ): Promise<ReminderLeadTimeDto> {
    return this.service.update(dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('lead-time PUT reached without an authenticated account');
  }
  return accountId;
}
