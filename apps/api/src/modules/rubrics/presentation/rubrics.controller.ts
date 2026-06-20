import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { RubricsService } from '../application/rubrics.service';

class LevelDto {
  @IsString() @MaxLength(500) label!: string;
  @IsOptional() @IsInt() @Min(0) points?: number;
}
class CriterionDto {
  @IsString() @MaxLength(500) label!: string;
  @IsOptional() @IsInt() @Min(0) weight?: number;
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => LevelDto)
  levels!: LevelDto[];
}
class RubricGridDto {
  @IsString() @MaxLength(200) name!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CriterionDto)
  criteria!: CriterionDto[];
}
class AttachRubricDto {
  @IsUUID() rubricId!: string;
  @IsOptional() @IsBoolean() requireRubric?: boolean;
}

@ApiTags('rubrics')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class RubricsController {
  constructor(private readonly rubrics: RubricsService) {}

  @Post('rubrics')
  @HttpCode(201)
  create(@CurrentUser() user: Principal, @Body() dto: RubricGridDto) {
    return this.rubrics.create(user, dto);
  }

  @Get('rubrics/:id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.rubrics.get(user, id);
  }

  @Get('rubrics')
  list(
    @CurrentUser() user: Principal,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.rubrics.list(
      user,
      page !== undefined ? Number(page) : 1,
      pageSize !== undefined ? Number(pageSize) : 20,
    );
  }

  @Put('rubrics/:id')
  @HttpCode(200)
  replace(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: RubricGridDto) {
    return this.rubrics.replaceGrid(user, id, dto);
  }

  @Delete('rubrics/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.rubrics.softDelete(user, id);
  }

  @Post('assessments/:id/rubric')
  @HttpCode(200)
  attachToAssessment(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: AttachRubricDto,
  ) {
    return this.rubrics.attachToAssessment(user, id, dto.rubricId, dto.requireRubric ?? false);
  }
}
