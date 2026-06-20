import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { TicketsService } from '../application/tickets.service';
import { TICKET_STATUSES, type TicketStatus } from '../domain/ticket-status';
import { TICKET_CATEGORIES, type TicketCategory } from '../domain/value-objects';

class OpenTicketDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  description!: string;

  @IsIn(TICKET_CATEGORIES)
  category!: TicketCategory;
}

class ReplyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  body!: string;
}

class AssignDto {
  @ValidateIf((o) => o.assigneeId !== null)
  @IsUUID()
  assigneeId!: string | null;
}

class StatusDto {
  @IsIn(TICKET_STATUSES)
  to!: TicketStatus;
}

class MineQueryDto {
  @IsOptional()
  @IsIn(TICKET_STATUSES)
  status?: TicketStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

class QueueQueryDto {
  @IsOptional()
  @IsIn(TICKET_STATUSES)
  status?: TicketStatus;

  @IsOptional()
  @IsIn(TICKET_CATEGORIES)
  category?: TicketCategory;

  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

@ApiTags('support')
@Controller({ version: '1', path: 'support' })
@UseGuards(JwtAuthGuard)
export class SupportController {
  constructor(private readonly tickets: TicketsService) {}

  // ── requester ────────────────────────────────────────────────────────────
  @Post('tickets')
  @RateLimit(20, 60)
  open(@CurrentUser() user: Principal, @Body() dto: OpenTicketDto) {
    return this.tickets.open(user, dto);
  }

  @Get('tickets/mine')
  async mine(@CurrentUser() user: Principal, @Query() query: MineQueryDto) {
    const r = await this.tickets.listMine(user, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.page ? { page: query.page } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    });
    return { data: r.items, meta: { page: r.page, limit: r.limit, total: r.total } };
  }

  @Get('tickets/:id')
  read(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.tickets.readThread(user, id);
  }

  @Post('tickets/:id/replies')
  @RateLimit(30, 60)
  reply(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: ReplyDto) {
    return this.tickets.reply(user, id, dto.body);
  }

  // ── staff queue ──────────────────────────────────────────────────────────
  @Get('queue')
  async queue(@CurrentUser() user: Principal, @Query() query: QueueQueryDto) {
    const r = await this.tickets.listQueue(user, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
      ...(query.page ? { page: query.page } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    });
    return { data: r.items, meta: { page: r.page, limit: r.limit, total: r.total } };
  }

  @Post('tickets/:id/assign')
  assign(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: AssignDto) {
    return this.tickets.assign(user, id, dto.assigneeId);
  }

  @Post('tickets/:id/status')
  status(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: StatusDto) {
    return this.tickets.changeStatus(user, id, dto.to);
  }
}
