import { Body, Controller, Delete, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { PoolService } from '../application/pool.service';
import { QuestionBankService } from '../application/question-bank.service';

class FromBankDto {
  @IsArray() @ArrayNotEmpty() @IsUUID('all', { each: true }) bankItemIds!: string[];
}

class PoolSectionDto {
  @IsOptional() @IsUUID() poolId?: string;
  @IsOptional() @IsString() selectorTag?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) bankItemIds?: string[];
  @IsOptional() @IsString() name?: string;
  @IsInt() @Min(1) drawCount!: number;
}

@ApiTags('assessments')
@Controller({ path: 'assessments', version: '1' })
@UseGuards(JwtAuthGuard)
export class AssessmentExtensionsController {
  constructor(
    private readonly bank: QuestionBankService,
    private readonly pools: PoolService,
  ) {}

  @Post(':id/questions/from-bank')
  @HttpCode(200)
  fromBank(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: FromBankDto) {
    return this.bank.addToAssessment(user, id, dto.bankItemIds);
  }

  @Post(':id/questions/:questionId/resync')
  @HttpCode(200)
  resync(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Param('questionId') questionId: string,
  ) {
    return this.bank.resyncQuestion(user, id, questionId);
  }

  @Put(':id/pool-section')
  @HttpCode(200)
  configurePool(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: PoolSectionDto,
  ) {
    return this.pools.configureSection(user, id, {
      ...(dto.poolId !== undefined ? { poolId: dto.poolId } : {}),
      ...(dto.selectorTag !== undefined ? { selectorTag: dto.selectorTag } : {}),
      ...(dto.bankItemIds !== undefined ? { bankItemIds: dto.bankItemIds } : {}),
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      drawCount: dto.drawCount,
    });
  }

  @Delete(':id/pool-section')
  @HttpCode(204)
  async removePool(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.pools.removeSection(user, id);
  }
}
