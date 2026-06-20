import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Module, type OnModuleInit } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { AssessmentsModule } from '../assessments/assessments.module';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { IntegrityModule } from '../integrity/integrity.module';
import { RubricsModule } from '../rubrics/rubrics.module';
import { RUBRIC_ASSESSMENT_REPOSITORY } from '../rubrics/rubrics.tokens';
import { SubmissionsModule } from '../submissions/submissions.module';
import { GradingService } from './application/grading.service';
import { GradingSubjectDataAdapter } from './infrastructure/grading-subject-data.adapter';
import { PrismaRubricAssessmentRepository } from './infrastructure/prisma-rubric-assessment.repository';

class ManualGradeDto {
  @IsInt() @Min(0) score!: number;
  @IsOptional() @IsInt() @Min(0) maxScore?: number;
  @IsOptional() @IsString() @MaxLength(5000) feedback?: string;
}

class RubricSelectionDto {
  @IsUUID() criterionId!: string;
  @IsUUID() levelId!: string;
  @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
class RubricGradeDto {
  @IsUUID() rubricId!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => RubricSelectionDto)
  selections!: RubricSelectionDto[];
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

  // 044: rubric grade — one level per criterion → weighted score; idempotent on (submission, rubric).
  @Post(':id/rubric-grade')
  @HttpCode(200)
  rubricGrade(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: RubricGradeDto,
  ) {
    return this.grading.rubricGrade(user, id, dto);
  }
}

/** Grading workflows (019, GATE). Auto + manual grading; resource-scoped to the owning instructor. */
@Module({
  imports: [
    AuthModule,
    AssessmentsModule,
    SubmissionsModule,
    ConsentModule,
    RubricsModule,
    // 045: brings the INTEGRITY_GATE binding (IntegrityGateAdapter) so autoGrade is fail-closed gated.
    IntegrityModule,
  ],
  controllers: [GradingController],
  providers: [
    GradingService,
    GradingSubjectDataAdapter,
    { provide: RUBRIC_ASSESSMENT_REPOSITORY, useClass: PrismaRubricAssessmentRepository },
  ],
  exports: [GradingService],
})
export class GradingModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: GradingSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
