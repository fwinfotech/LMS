import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentActor } from '../common/decorators/current-actor.decorator';
import type { RequestActor } from '../common/request-actor';
import { OrgScoped } from '../rbac/org-scoped.decorator';
import { RequirePermission } from '../rbac/require-permission.decorator';
import {
  IssueJoinLinkRequestDto,
  IssueJoinLinkResponseDto,
  JoinLinkListResponseDto,
} from './dto/join-links.dto';
import { toJoinLinkDto } from './meetings.mappers';
import { MeetingsService } from './meetings.service';

/** Contract: specs/002-meetings-scheduling/contracts/join-links.md (member side). */
@ApiTags('join-links')
@Controller('conferencing/orgs/:orgId/meetings/:meetingId/join-links')
export class JoinLinksController {
  constructor(private readonly meetings: MeetingsService) {}

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Issue an additional host/participant or per-occurrence join link' })
  @ApiCreatedResponse({ type: IssueJoinLinkResponseDto })
  async issue(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Body() dto: IssueJoinLinkRequestDto,
  ): Promise<IssueJoinLinkResponseDto> {
    const { joinLink, url } = await this.meetings.issueJoinLink(
      actor,
      meetingId,
      dto.role,
      dto.occurrenceId,
    );
    return { joinLink: toJoinLinkDto(joinLink, url) };
  }

  @OrgScoped()
  @RequirePermission('meeting:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List join links (url omitted — raw token shown only at issuance)' })
  @ApiOkResponse({ type: JoinLinkListResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<JoinLinkListResponseDto> {
    const links = await this.meetings.listJoinLinks(actor, meetingId);
    return { items: links.map((link) => toJoinLinkDto(link, null)) };
  }

  @OrgScoped()
  @RequirePermission('meeting:update')
  @Delete(':linkId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'linkId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke a join link (409 JOIN_LINK_REVOKED if already revoked)' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('linkId') linkId: string,
  ): Promise<void> {
    await this.meetings.revokeJoinLink(actor, meetingId, linkId);
  }
}
