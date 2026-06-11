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
  OccurrenceListResponseDto,
  OccurrenceResponseDto,
  ListOccurrencesQueryDto,
  SeriesUpdateResponseDto,
  UpdateOccurrenceRequestDto,
  UpdateSeriesRequestDto,
} from './dto/occurrences.dto.js';
import { MeetingResponseDto } from './dto/meetings.dto.js';
import { OccurrencesService } from './occurrences.service.js';

/** Contract: specs/002-meetings-scheduling/contracts/occurrences.md (org-scoped). */
@ApiTags('occurrences')
@Controller('orgs/:orgId/meetings/:meetingId')
export class OccurrencesController {
  constructor(private readonly occurrences: OccurrencesService) {}

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get('occurrences')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List materialized occurrences (reflects SKIPPED/override)' })
  @ApiOkResponse({ type: OccurrenceListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Query() query: ListOccurrencesQueryDto,
  ): Promise<OccurrenceListResponseDto> {
    return this.occurrences.list(actor, meetingId, query);
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get('occurrences/:occurrenceId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'occurrenceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get one occurrence' })
  @ApiOkResponse({ type: OccurrenceResponseDto })
  async get(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('occurrenceId') occurrenceId: string,
  ): Promise<OccurrenceResponseDto> {
    const occurrence = await this.occurrences.get(actor, meetingId, occurrenceId);
    return { occurrence };
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Patch('occurrences/:occurrenceId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'occurrenceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Edit/reschedule a single occurrence as an override (FR-013)' })
  @ApiOkResponse({ type: OccurrenceResponseDto })
  async update(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('occurrenceId') occurrenceId: string,
    @Body() dto: UpdateOccurrenceRequestDto,
  ): Promise<OccurrenceResponseDto> {
    const occurrence = await this.occurrences.update(
      actor,
      meetingId,
      occurrenceId,
      dto,
    );
    return { occurrence };
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post('occurrences/:occurrenceId/skip')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'occurrenceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Skip a single occurrence (FR-014; links revoked, reminders cancelled)' })
  @ApiOkResponse({ type: OccurrenceResponseDto })
  async skip(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('occurrenceId') occurrenceId: string,
  ): Promise<OccurrenceResponseDto> {
    const occurrence = await this.occurrences.skip(actor, meetingId, occurrenceId);
    return { occurrence };
  }

  @OrgScoped()
  @RequirePermission('meeting:cancel')
  @Post('occurrences/:occurrenceId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'occurrenceId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Cancel a single occurrence (FR-016; terminal, links revoked)' })
  @ApiOkResponse({ type: OccurrenceResponseDto })
  async cancel(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('occurrenceId') occurrenceId: string,
  ): Promise<OccurrenceResponseDto> {
    const occurrence = await this.occurrences.cancel(
      actor,
      meetingId,
      occurrenceId,
    );
    return { occurrence };
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Patch('series')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Edit the whole series (FR-015; future non-overridden adopt the change)' })
  @ApiOkResponse({ type: SeriesUpdateResponseDto })
  async updateSeries(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: UpdateSeriesRequestDto,
  ): Promise<SeriesUpdateResponseDto> {
    return this.occurrences.updateSeries(actor, meetingId, dto);
  }

  @OrgScoped()
  @RequirePermission('meeting:cancel')
  @Post('series/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Cancel the whole series (FR-016; future cancelled, past retained)' })
  @ApiOkResponse({ type: MeetingResponseDto })
  async cancelSeries(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<MeetingResponseDto> {
    return this.occurrences.cancelSeries(actor, meetingId);
  }
}
