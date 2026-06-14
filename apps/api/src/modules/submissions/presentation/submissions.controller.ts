import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { SubmissionsService } from '../application/submissions.service';

class AnswerDto {
  @IsString() questionId!: string;
  @IsArray() response!: (number | string)[];
}
class SubmitDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  fileAssetIds?: string[];
}

@ApiTags('submissions')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  @Post('assessments/:assessmentId/submissions')
  @HttpCode(201)
  @RateLimit(30, 60)
  submit(
    @CurrentUser() u: Principal,
    @Param('assessmentId') assessmentId: string,
    @Body() dto: SubmitDto,
  ) {
    return this.submissions.submit(u, assessmentId, {
      answers: dto.answers,
      ...(dto.fileAssetIds !== undefined ? { fileAssetIds: dto.fileAssetIds } : {}),
    });
  }

  @Get('assessments/:assessmentId/submissions/mine')
  mine(@CurrentUser() u: Principal, @Param('assessmentId') assessmentId: string) {
    return this.submissions.listMine(u, assessmentId);
  }

  @Get('assessments/:assessmentId/submissions')
  forGrading(@CurrentUser() u: Principal, @Param('assessmentId') assessmentId: string) {
    return this.submissions.listForGrading(u, assessmentId);
  }
}
