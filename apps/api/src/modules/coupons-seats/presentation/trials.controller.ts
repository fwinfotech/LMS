import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { TrialsService } from '../application/trials.service';

class StartTrialDto {
  @IsUUID() courseId!: string;
  @IsOptional() @IsUUID() learnerId?: string;
}

@ApiTags('trials')
@Controller({ path: 'trials', version: '1' })
@UseGuards(JwtAuthGuard)
export class TrialsController {
  constructor(private readonly trials: TrialsService) {}

  @Post()
  start(@CurrentUser() user: Principal, @Body() dto: StartTrialDto) {
    return this.trials.startTrial(user, {
      courseId: dto.courseId,
      ...(dto.learnerId !== undefined ? { learnerId: dto.learnerId } : {}),
    });
  }

  @Get('mine')
  mine(@CurrentUser() user: Principal) {
    return this.trials.listMine(user);
  }
}
