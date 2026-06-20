import { Body, Controller, Get, HttpCode, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ContentStandardsService } from '../application/content-standards.service';
import { RuntimeCommitDto } from './dtos';

/**
 * 052 learner runtime surface. Open a resumable package session and commit SCORM run-time data. The
 * learner is authenticated (JwtAuthGuard) and resource-scoped to their OWN session (the service rejects a
 * cross-learner commit, RUNTIME-WRITEBACK-LEARNER-SCOPED). The commit body is Zod-validated in the service
 * before any write (Art. XVIII).
 */
@ApiTags('content-standards')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ContentStandardsRuntimeController {
  constructor(private readonly service: ContentStandardsService) {}

  @Get('lessons/:lessonId/package-session')
  openSession(@CurrentUser() user: Principal, @Param('lessonId') lessonId: string) {
    return this.service.openSession(user, lessonId);
  }

  @Put('package-sessions/:sessionId/runtime')
  @HttpCode(200)
  @RateLimit(120, 60)
  commitRuntime(
    @CurrentUser() user: Principal,
    @Param('sessionId') sessionId: string,
    @Body() dto: RuntimeCommitDto,
  ) {
    // Pass the raw DTO through; the service re-validates with Zod (the boundary schema) before writing.
    return this.service.commitRuntime(user, sessionId, { ...dto });
  }
}
