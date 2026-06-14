import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizePageParams } from '@repo/shared-kernel';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CatalogService } from '../application/catalog.service';

export class CatalogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
@UseGuards(JwtAuthGuard)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('courses')
  courses(@CurrentUser() user: Principal, @Query() q: CatalogQueryDto) {
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    return this.catalog.searchCourses(user, {
      page,
      limit,
      ...(q.q !== undefined ? { q: q.q } : {}),
    });
  }
}
