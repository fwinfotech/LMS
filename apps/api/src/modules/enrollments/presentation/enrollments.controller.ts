import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { EnrollmentsService } from '../application/enrollments.service';

export class EnrollDto {
  @IsOptional()
  @IsString()
  learnerId?: string; // admin-enroll a specific learner; omit to self-enroll
}

@ApiTags('enrollments')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class EnrollmentsController {
  constructor(private readonly enrollments: EnrollmentsService) {}

  @Post('courses/:courseId/enroll')
  @HttpCode(200)
  @RateLimit(30, 60)
  enroll(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: EnrollDto,
  ) {
    return this.enrollments.enroll(user, courseId, dto.learnerId);
  }

  @Post('courses/:courseId/withdraw')
  @HttpCode(204)
  async withdraw(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: EnrollDto,
  ) {
    await this.enrollments.withdraw(user, courseId, dto.learnerId);
  }

  @Get('me/enrollments')
  mine(@CurrentUser() user: Principal) {
    return this.enrollments.listMine(user);
  }
}
