import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import type { Principal } from '../../../auth/application/policy.service';
import { CurrentUser } from '../../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/presentation/jwt-auth.guard';
import { EditBodyDto, PageQueryDto } from '../../presentation/discussions.dto';
import { DirectMessagesService } from '../application/direct-messages.service';

export class SendDmDto {
  @IsUUID() recipientId!: string;
  @IsString() @MinLength(1) @MaxLength(10000) body!: string;
}

/** Private DM inbox (049): inbox, unread count, send, read messages, mark-read, edit/delete. */
@ApiTags('direct-messages')
@Controller({ path: 'direct-messages', version: '1' })
@UseGuards(JwtAuthGuard)
export class DirectMessagesController {
  constructor(private readonly dm: DirectMessagesService) {}

  @Get()
  inbox(@CurrentUser() u: Principal, @Query() q: PageQueryDto) {
    return this.dm.listInbox(u, q);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() u: Principal) {
    return this.dm.unreadCount(u);
  }

  @Post()
  @HttpCode(201)
  send(@CurrentUser() u: Principal, @Body() dto: SendDmDto) {
    return this.dm.send(u, dto.recipientId, dto.body);
  }

  @Get(':conversationId/messages')
  messages(
    @CurrentUser() u: Principal,
    @Param('conversationId') conversationId: string,
    @Query() q: PageQueryDto,
  ) {
    return this.dm.listMessages(u, conversationId, q);
  }

  @Post(':conversationId/read')
  @HttpCode(204)
  async markRead(
    @CurrentUser() u: Principal,
    @Param('conversationId') conversationId: string,
  ): Promise<void> {
    await this.dm.markRead(u, conversationId);
  }

  @Patch('messages/:messageId')
  editMessage(
    @CurrentUser() u: Principal,
    @Param('messageId') messageId: string,
    @Body() dto: EditBodyDto,
  ) {
    return this.dm.editMessage(u, messageId, dto.body);
  }

  @Delete('messages/:messageId')
  @HttpCode(204)
  async deleteMessage(
    @CurrentUser() u: Principal,
    @Param('messageId') messageId: string,
  ): Promise<void> {
    await this.dm.deleteMessage(u, messageId);
  }
}
