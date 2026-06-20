import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { SendAnnouncement } from '../application/send-announcement.use-case';

class CreateAnnouncementDto {
  @IsString()
  @IsIn(['organization', 'course'])
  audienceType!: 'organization' | 'course';

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  body!: string;
}

/**
 * 033 — announcements (FR-002). Author + send to the whole org or a course's enrolled learners. Fan-out
 * is off the request path (subscriber), so the response is 202. `Idempotency-Key` is supported by the
 * global interceptor (a replayed key returns the cached 202; a different body under the same key → 409).
 */
@ApiTags('announcements')
@Controller({ path: 'announcements', version: '1' })
@UseGuards(JwtAuthGuard)
export class AnnouncementsController {
  constructor(private readonly announcements: SendAnnouncement) {}

  @Post()
  @HttpCode(202)
  async create(
    @CurrentUser() user: Principal,
    @Body() dto: CreateAnnouncementDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.announcements.send(user, {
      audienceType: dto.audienceType,
      courseId: dto.courseId,
      title: dto.title,
      body: dto.body,
    });
    res.status(202);
    return result;
  }
}
