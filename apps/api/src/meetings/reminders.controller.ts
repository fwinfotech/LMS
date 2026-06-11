import { Controller, Get, Param, Query } from '@nestjs/common';
import {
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
  ListRemindersQueryDto,
  ReminderListResponseDto,
} from './dto/reminders.dto.js';
import { toReminderDto } from './meetings.mappers.js';
import { MeetingsService } from './meetings.service.js';

/**
 * T077 — reminder schedule read (contracts/reminders.md). No public reminder
 * API; firing stays internal (ReminderSweeper). Read-only view so a
 * practitioner can confirm what will fire.
 */
@ApiTags('reminders')
@Controller('orgs/:orgId/meetings/:meetingId/reminders')
export class RemindersController {
  constructor(private readonly meetings: MeetingsService) {}

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read the reminder schedule for a meeting (all occurrences)' })
  @ApiOkResponse({ type: ReminderListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Query() query: ListRemindersQueryDto,
  ): Promise<ReminderListResponseDto> {
    const page = await this.meetings.listReminders(actor, meetingId, {
      occurrenceId: query.occurrenceId,
      state: query.state,
      limit: query.limit,
      cursor: query.cursor,
    });
    return { items: page.items.map(toReminderDto), nextCursor: page.nextCursor };
  }
}
