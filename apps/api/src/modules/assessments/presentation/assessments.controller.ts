import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { AssessmentsService } from '../application/assessments.service';

class CreateAssessmentDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
}
class UpdateAssessmentDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsDateString() dueAt?: string | null;
  @IsOptional() @IsInt() @Min(0) timeLimitMinutes?: number | null;
  @IsOptional() @IsInt() @Min(1) maxAttempts?: number;
  @IsOptional() @IsBoolean() shuffle?: boolean;
}
class QuestionDto {
  @IsOptional() @IsString() id?: string;
  @IsString() type!: string;
  @IsString() @MaxLength(2000) prompt!: string;
  @IsOptional() @IsArray() options?: string[];
  @IsOptional() @IsArray() correctAnswers?: (number | string)[];
  @IsOptional() @IsInt() @Min(0) @Max(1000) points?: number;
}
class SetQuestionsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

@ApiTags('assessments')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Post('courses/:courseId/assessments')
  @HttpCode(201)
  create(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: CreateAssessmentDto,
  ) {
    return this.assessments.create(u, courseId, dto.title);
  }

  @Get('courses/:courseId/assessments')
  list(@CurrentUser() u: Principal, @Param('courseId') courseId: string) {
    return this.assessments.listByCourse(u, courseId);
  }

  @Patch('assessments/:id')
  update(@CurrentUser() u: Principal, @Param('id') id: string, @Body() dto: UpdateAssessmentDto) {
    return this.assessments.update(u, id, {
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      rules: {
        ...(dto.dueAt !== undefined
          ? { dueAt: dto.dueAt === null ? null : new Date(dto.dueAt) }
          : {}),
        ...(dto.timeLimitMinutes !== undefined ? { timeLimitMinutes: dto.timeLimitMinutes } : {}),
        ...(dto.maxAttempts !== undefined ? { maxAttempts: dto.maxAttempts } : {}),
        ...(dto.shuffle !== undefined ? { shuffle: dto.shuffle } : {}),
      },
    });
  }

  @Put('assessments/:id/questions')
  setQuestions(@CurrentUser() u: Principal, @Param('id') id: string, @Body() dto: SetQuestionsDto) {
    return this.assessments.setQuestions(u, id, dto.questions);
  }

  @Post('assessments/:id/publish')
  @HttpCode(200)
  publish(@CurrentUser() u: Principal, @Param('id') id: string) {
    return this.assessments.publish(u, id);
  }

  @Post('assessments/:id/unpublish')
  @HttpCode(200)
  unpublish(@CurrentUser() u: Principal, @Param('id') id: string) {
    return this.assessments.unpublish(u, id);
  }

  @Get('assessments/:id')
  get(@CurrentUser() u: Principal, @Param('id') id: string) {
    return this.assessments.getForAuthor(u, id);
  }

  @Get('assessments/:id/take')
  take(@CurrentUser() u: Principal, @Param('id') id: string) {
    return this.assessments.getForLearner(u, id);
  }
}
