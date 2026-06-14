import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ProgressService } from '../application/progress.service';

@ApiTags('progress')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
export class ProgressController {
  constructor(private readonly progress: ProgressService) {}

  @Post(':courseId/lessons/:lessonId/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
  ) {
    return this.progress.recordCompletion(user, courseId, lessonId);
  }

  @Get(':courseId/progress')
  get(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.progress.getProgress(user, courseId);
  }
}
