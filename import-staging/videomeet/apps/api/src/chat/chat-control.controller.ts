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
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { ChatControlService } from './chat-control.service.js';
import { ChatModerationService } from './chat-moderation.service.js';
import {
  ChatMessageDto,
  ChatPolicyDto,
  ChatStaffConfigDto,
  DeleteMessageDto,
  PinMessageDto,
  UnpinMessageDto,
} from './dto/chat.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T045/T055 — the PUBLIC host chat-control surface (US4/US7). `@Public()`, the
 * host/staff token verified in-handler; host-only controls re-check the host signal
 * server-side (default-deny + recorded). Pin/unpin, canned/compliance read, and the
 * moderation delete. The PUT /chat/policy from US2 lives on chat.controller.ts per
 * the contract split.
 */
@ApiTags('session')
@Controller('session')
export class ChatControlController {
  constructor(
    private readonly control: ChatControlService,
    private readonly moderation: ChatModerationService,
  ) {}

  @Public()
  @Post(':meetingId/chat/pin')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Pin a message — host-only, LWW, ACTIVE target only (FR-014)' })
  @ApiOkResponse({ type: ChatPolicyDto })
  async pin(
    @Param('meetingId') meetingId: string,
    @Body() dto: PinMessageDto,
    @Req() req: Request,
  ): Promise<ChatPolicyDto> {
    return this.control.pin({
      sessionToken: dto.sessionToken,
      meetingId,
      messageId: dto.messageId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Delete(':meetingId/chat/pin')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Unpin — host-only, idempotent (FR-014)' })
  @ApiOkResponse({ type: ChatPolicyDto })
  async unpin(
    @Param('meetingId') meetingId: string,
    @Body() dto: UnpinMessageDto,
    @Req() req: Request,
  ): Promise<ChatPolicyDto> {
    return this.control.unpin({
      sessionToken: dto.sessionToken,
      meetingId,
      correlationId: correlationOf(req),
    });
  }

  @Public()
  @Get(':meetingId/chat/staff')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Read canned messages + compliance prompts — staff only (FR-015)' })
  @ApiOkResponse({ type: ChatStaffConfigDto })
  async staff(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<ChatStaffConfigDto> {
    return this.control.getStaffConfig({
      sessionToken: bearerOf(req),
      meetingId,
    });
  }

  @Public()
  @Post(':meetingId/chat/messages/:messageId/delete')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'messageId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Moderation delete — default-deny; tombstones (never erases) (FR-018/FR-020)' })
  @ApiOkResponse({ type: ChatMessageDto })
  async deleteMessage(
    @Param('meetingId') meetingId: string,
    @Param('messageId') messageId: string,
    @Body() dto: DeleteMessageDto,
    @Req() req: Request,
  ): Promise<ChatMessageDto> {
    return this.moderation.moderateDelete({
      sessionToken: dto.sessionToken,
      meetingId,
      messageId,
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      ...(dto.hard !== undefined ? { hard: dto.hard } : {}),
      correlationId: correlationOf(req),
    });
  }
}
