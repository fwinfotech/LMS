import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsArray, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { QuestionBankService } from '../application/question-bank.service';

class CreateItemDto {
  @IsString() @MaxLength(40) type!: string;
  @IsString() @MaxLength(2000) prompt!: string;
  @IsOptional() @IsArray() options?: unknown[];
  @IsOptional() @IsArray() correctAnswers?: unknown[];
  @IsOptional() @IsInt() @Min(0) points?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
}

class NewVersionDto {
  @IsString() @MaxLength(40) type!: string;
  @IsString() @MaxLength(2000) prompt!: string;
  @IsOptional() @IsArray() options?: unknown[];
  @IsOptional() @IsArray() correctAnswers?: unknown[];
  @IsOptional() @IsInt() @Min(0) points?: number;
}

class UpdateTagsDto {
  @IsArray() @IsString({ each: true }) tags!: string[];
}

@ApiTags('question-bank')
@Controller({ path: 'question-bank/items', version: '1' })
@UseGuards(JwtAuthGuard)
export class QuestionBankController {
  constructor(private readonly bank: QuestionBankService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: Principal, @Body() dto: CreateItemDto) {
    return this.bank.createItem(user, dto);
  }

  @Post(':itemId/versions')
  @HttpCode(201)
  newVersion(
    @CurrentUser() user: Principal,
    @Param('itemId') itemId: string,
    @Body() dto: NewVersionDto,
  ) {
    return this.bank.newVersion(user, itemId, dto);
  }

  @Patch(':itemId')
  @HttpCode(200)
  async updateTags(
    @CurrentUser() user: Principal,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateTagsDto,
  ) {
    await this.bank.updateTags(user, itemId, dto.tags);
    return { ok: true };
  }

  @Get()
  search(
    @CurrentUser() user: Principal,
    @Query('tag') tag?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.bank.searchItems(user, {
      ...(tag !== undefined ? { tag } : {}),
      ...(q !== undefined ? { q } : {}),
      ...(page !== undefined ? { page: Number(page) } : {}),
      ...(pageSize !== undefined ? { pageSize: Number(pageSize) } : {}),
    });
  }

  @Delete(':itemId')
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal, @Param('itemId') itemId: string) {
    await this.bank.softDelete(user, itemId);
  }
}
