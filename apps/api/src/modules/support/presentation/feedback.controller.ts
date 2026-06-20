import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { FeedbackService } from '../application/feedback.service';
import { FEEDBACK_KINDS, type FeedbackKind } from '../domain/value-objects';

class SubmitFeedbackDto {
  @IsIn(FEEDBACK_KINDS)
  kind!: FeedbackKind;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  message!: string;
}

class ListFeedbackQueryDto {
  @IsOptional()
  @IsIn(FEEDBACK_KINDS)
  kind?: FeedbackKind;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

@ApiTags('feedback')
@Controller({ version: '1', path: 'feedback' })
@UseGuards(JwtAuthGuard)
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  /** Any signed-in member submits a fire-and-forget feedback item (054, FR-012). Rate-limited. */
  @Post()
  @RateLimit(20, 60)
  async submit(@CurrentUser() user: Principal, @Body() dto: SubmitFeedbackDto) {
    const rec = await this.feedback.submit(user, dto.kind, dto.message);
    return { id: rec.id, kind: rec.kind, createdAt: rec.createdAt };
  }

  /** Staff-only read-only feedback list (054, FR-012/018). Never appears in the ticket queue. */
  @Get()
  async list(@CurrentUser() user: Principal, @Query() query: ListFeedbackQueryDto) {
    const r = await this.feedback.list(user, {
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.page ? { page: query.page } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    });
    return { data: r.items, meta: { page: r.page, limit: r.limit, total: r.total } };
  }
}
