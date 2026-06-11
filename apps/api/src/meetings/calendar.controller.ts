import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CalendarService } from './calendar.service.js';

function normalizeRole(value: string | undefined): 'HOST' | 'PARTICIPANT' {
  return value === 'HOST' ? 'HOST' : 'PARTICIPANT';
}

/** Contract: specs/002-meetings-scheduling/contracts/calendar.md (org-scoped). */
@ApiTags('calendar')
@Controller('orgs/:orgId/meetings/:meetingId')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get('calendar.ics')
  @Header('content-type', 'text/calendar; charset=utf-8')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'role', required: false, enum: ['PARTICIPANT', 'HOST'] })
  @ApiOperation({ summary: 'Download a .ics for a meeting/series (cancelled never an active event)' })
  @ApiOkResponse({ schema: { type: 'string' } })
  async meeting(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Query('role') role?: string,
  ): Promise<string> {
    return this.calendar.exportMeeting(actor, meetingId, normalizeRole(role));
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get('occurrences/:occurrenceId/calendar.ics')
  @Header('content-type', 'text/calendar; charset=utf-8')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'occurrenceId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'role', required: false, enum: ['PARTICIPANT', 'HOST'] })
  @ApiOperation({ summary: 'Download a .ics for a single occurrence' })
  @ApiOkResponse({ schema: { type: 'string' } })
  async occurrence(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('occurrenceId') occurrenceId: string,
    @Query('role') role?: string,
  ): Promise<string> {
    return this.calendar.exportOccurrence(
      actor,
      meetingId,
      occurrenceId,
      normalizeRole(role),
    );
  }
}
