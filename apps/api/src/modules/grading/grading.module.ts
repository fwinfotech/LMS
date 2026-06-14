import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

import { AssessmentsModule } from '../assessments/assessments.module';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubmissionsModule } from '../submissions/submissions.module';
import { GradingService } from './application/grading.service';

class ManualGradeDto {
  @IsInt() @Min(0) score!: number;
  @IsOptional() @IsInt() @Min(0) maxScore?: number;
  @IsOptional() @IsString() @MaxLength(5000) feedback?: string;
}

@ApiTags('grading')
@Controller({ path: 'grading/submissions', version: '1' })
@UseGuards(JwtAuthGuard)
class GradingController {
  constructor(private readonly grading: GradingService) {}

  @Post(':id/auto')
  @HttpCode(200)
  auto(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.grading.autoGrade(user, id);
  }

  // re-run grading for a stuck/changed submission (FR: a stuck job can be retried) — idempotent
  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.grading.autoGrade(user, id);
  }

  @Post(':id/grade')
  @HttpCode(200)
  manual(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: ManualGradeDto) {
    return this.grading.manualGrade(user, id, dto);
  }
}

/** Grading workflows (019, GATE). Auto + manual grading; resource-scoped to the owning instructor. */
@Module({
  imports: [AuthModule, AssessmentsModule, SubmissionsModule],
  controllers: [GradingController],
  providers: [GradingService],
  exports: [GradingService],
})
export class GradingModule {}
