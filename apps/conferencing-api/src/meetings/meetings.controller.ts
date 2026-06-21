import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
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
  CreateMeetingRequestDto,
  CreateMeetingResponseDto,
  ListMeetingsQueryDto,
  MeetingListResponseDto,
  MeetingResponseDto,
  RescheduleMeetingRequestDto,
  RescheduleMeetingResponseDto,
  UpdateMeetingRequestDto,
} from './dto/meetings.dto.js';
import { MeetingsService } from './meetings.service.js';

/** Contract: specs/002-meetings-scheduling/contracts/meetings.md (org-scoped). */
@ApiTags('meetings')
@Controller('orgs/:orgId/meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @OrgScoped()
  @RequirePermission('meeting:create')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Create an instant, scheduled, or recurring meeting (FR-001..FR-003)' })
  @ApiCreatedResponse({ type: CreateMeetingResponseDto })
  async create(
    @CurrentActor() actor: RequestActor,
    @Body() dto: CreateMeetingRequestDto,
  ): Promise<CreateMeetingResponseDto> {
    return this.meetings.create(actor, dto);
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List meetings visible to the actor (HOST/Assistant auto-filtered)' })
  @ApiOkResponse({ type: MeetingListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Query() query: ListMeetingsQueryDto,
  ): Promise<MeetingListResponseDto> {
    return this.meetings.list(actor, query);
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get(':meetingId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get a meeting (404 if not visible under own-scope)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async get(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<MeetingResponseDto> {
    return this.meetings.get(actor, meetingId);
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Patch(':meetingId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Edit non-temporal meeting metadata (409 on cancelled/ended)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async update(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: UpdateMeetingRequestDto,
  ): Promise<MeetingResponseDto> {
    return this.meetings.update(actor, meetingId, dto);
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post(':meetingId/reschedule')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Reschedule a non-recurring meeting (links kept, reminders recomputed)',
  })
  @ApiOkResponse({ type: RescheduleMeetingResponseDto })
  async reschedule(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: RescheduleMeetingRequestDto,
  ): Promise<RescheduleMeetingResponseDto> {
    return this.meetings.reschedule(actor, meetingId, dto);
  }

  @OrgScoped()
  @RequirePermission('meeting:cancel')
  @Post(':meetingId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Cancel the meeting — all links invalidated immediately (SC-006)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async cancel(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<MeetingResponseDto> {
    return this.meetings.cancel(actor, meetingId);
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post(':meetingId/start')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Start a scheduled meeting (SCHEDULED → STARTED; 409 otherwise)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async start(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<MeetingResponseDto> {
    return this.meetings.start(actor, meetingId);
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post(':meetingId/end')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'End a started meeting (STARTED → ENDED; 409 otherwise)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async end(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<MeetingResponseDto> {
    return this.meetings.end(actor, meetingId);
  }
}
