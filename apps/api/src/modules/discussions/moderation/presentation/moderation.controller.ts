import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import type { Principal } from '../../../auth/application/policy.service';
import { CurrentUser } from '../../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/presentation/jwt-auth.guard';
import type { ModerationTargetType } from '../../domain/ports';
import { PageQueryDto } from '../../presentation/discussions.dto';
import { ModerationService } from '../application/moderation.service';

const TARGET_TYPES: ModerationTargetType[] = ['post', 'direct_message'];

export class ModerateDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class ReportDto {
  @IsIn(TARGET_TYPES) targetType!: ModerationTargetType;
  @IsUUID() targetId!: string;
  @IsString() @MinLength(1) @MaxLength(1000) reason!: string;
}

export class ResolveReportDto {
  @IsIn(['resolved', 'dismissed']) outcome!: 'resolved' | 'dismissed';
}

const asTargetType = (t: string): ModerationTargetType => {
  if (t !== 'post' && t !== 'direct_message') throw new BadRequestException('invalid_target_type');
  return t;
};

/** Moderation + reporting (049): hide/remove/restore, report (deduped), list queue, resolve. */
@ApiTags('moderation')
@Controller({ path: 'moderation', version: '1' })
@UseGuards(JwtAuthGuard)
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Post(':targetType/:targetId/hide')
  @HttpCode(204)
  async hide(
    @CurrentUser() u: Principal,
    @Param('targetType') targetType: string,
    @Param('targetId') targetId: string,
    @Body() dto: ModerateDto,
  ): Promise<void> {
    await this.moderation.hide(u, asTargetType(targetType), targetId, dto.reason);
  }

  @Post(':targetType/:targetId/remove')
  @HttpCode(204)
  async remove(
    @CurrentUser() u: Principal,
    @Param('targetType') targetType: string,
    @Param('targetId') targetId: string,
    @Body() dto: ModerateDto,
  ): Promise<void> {
    await this.moderation.remove(u, asTargetType(targetType), targetId, dto.reason);
  }

  @Post(':targetType/:targetId/restore')
  @HttpCode(204)
  async restore(
    @CurrentUser() u: Principal,
    @Param('targetType') targetType: string,
    @Param('targetId') targetId: string,
    @Body() dto: ModerateDto,
  ): Promise<void> {
    await this.moderation.restore(u, asTargetType(targetType), targetId, dto.reason);
  }

  @Post('reports')
  @HttpCode(201)
  report(@CurrentUser() u: Principal, @Body() dto: ReportDto) {
    return this.moderation.report(u, dto.targetType, dto.targetId, dto.reason);
  }

  @Get('reports')
  listReports(@CurrentUser() u: Principal, @Query() q: PageQueryDto) {
    return this.moderation.listReports(u, q);
  }

  @Post('reports/:reportId/resolve')
  @HttpCode(204)
  async resolve(
    @CurrentUser() u: Principal,
    @Param('reportId') reportId: string,
    @Body() dto: ResolveReportDto,
  ): Promise<void> {
    await this.moderation.resolveReport(u, reportId, dto.outcome);
  }
}
