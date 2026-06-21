import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { ChatService } from './chat.service.js';
import { ChatControlService } from './chat-control.service.js';
import { ChatPrivateService } from './chat-private.service.js';
import {
  ChatHistoryDto,
  ChatMessageDto,
  ChatPolicyDto,
  PostAnnouncementDto,
  PostPrivateMessageDto,
  PostRoomMessageDto,
  SetChatPolicyDto,
} from './dto/chat.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for GET (the 004 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T026/T033/T039 — the PUBLIC chat surface (US1/US2/US3). `@Public()`, the session
 * token verified in-handler by each service; never `@OrgScoped` (the 004/005
 * pattern). Post room/announcement/private message, read authoritative history, set
 * policy. Pin/unpin/staff/moderation live on the sibling control controller.
 */
@ApiTags('session')
@Controller('session')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly priv: ChatPrivateService,
    private readonly control: ChatControlService,
  ) {}

  @Public()
  @Post(':meetingId/chat/messages')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Post a room message — history, NOT audit (FR-001/FR-004/FR-027)' })
  @ApiCreatedResponse({ type: ChatMessageDto })
  async postRoomMessage(
    @Param('meetingId') meetingId: string,
    @Body() dto: PostRoomMessageDto,
    @Req() req: Request,
  ): Promise<ChatMessageDto> {
    return this.chat.postRoomMessage({
      sessionToken: dto.sessionToken,
      meetingId,
      ...(dto.body !== undefined ? { body: dto.body } : {}),
      ...(dto.fileRef !== undefined ? { fileRef: dto.fileRef } : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/chat/announcements')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Post an announcement — default-deny on who may announce (FR-005/FR-006)',
  })
  @ApiCreatedResponse({ type: ChatMessageDto })
  async postAnnouncement(
    @Param('meetingId') meetingId: string,
    @Body() dto: PostAnnouncementDto,
    @Req() req: Request,
  ): Promise<ChatMessageDto> {
    return this.chat.postAnnouncement({
      sessionToken: dto.sessionToken,
      meetingId,
      body: dto.body,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Post(':meetingId/chat/private')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Send a private message — default-deny role-pair matrix (FR-008/FR-009)',
  })
  @ApiCreatedResponse({ type: ChatMessageDto })
  async postPrivate(
    @Param('meetingId') meetingId: string,
    @Body() dto: PostPrivateMessageDto,
    @Req() req: Request,
  ): Promise<ChatMessageDto> {
    return this.priv.postPrivateMessage({
      sessionToken: dto.sessionToken,
      meetingId,
      recipientParticipantIds: dto.recipientParticipantIds,
      ...(dto.body !== undefined ? { body: dto.body } : {}),
      ...(dto.fileRef !== undefined ? { fileRef: dto.fileRef } : {}),
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/chat')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'scope', required: false, enum: ['room', 'announcement', 'private'] })
  @ApiQuery({ name: 'before', required: false, type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: 'number' })
  @ApiOperation({ summary: 'Read the authoritative chat history (FR-002)' })
  @ApiOkResponse({ type: ChatHistoryDto })
  async getHistory(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
    @Query('scope') scope?: 'room' | 'announcement' | 'private',
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ): Promise<ChatHistoryDto> {
    return this.chat.getHistory({
      sessionToken: bearerOf(req),
      meetingId,
      ...(scope !== undefined ? { scope } : {}),
      ...(before !== undefined ? { before } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
    });
  }

  @Public()
  @Put(':meetingId/chat/policy')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Set the announce/private policy — host-only, recorded (FR-007/FR-011)',
  })
  @ApiOkResponse({ type: ChatPolicyDto })
  async setPolicy(
    @Param('meetingId') meetingId: string,
    @Body() dto: SetChatPolicyDto,
    @Req() req: Request,
  ): Promise<ChatPolicyDto> {
    return this.control.setPolicy({
      sessionToken: dto.sessionToken,
      meetingId,
      ...(dto.announceMode !== undefined ? { announceMode: dto.announceMode } : {}),
      ...(dto.allowHostParticipantPrivate !== undefined
        ? { allowHostParticipantPrivate: dto.allowHostParticipantPrivate }
        : {}),
      ...(dto.allowAssistantParticipantPrivate !== undefined
        ? { allowAssistantParticipantPrivate: dto.allowAssistantParticipantPrivate }
        : {}),
      correlationId: correlationOf(req),
    });
  }
}
