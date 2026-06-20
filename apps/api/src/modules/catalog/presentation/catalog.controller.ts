import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizePageParams } from '@repo/shared-kernel';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CatalogService } from '../application/catalog.service';

/** Coerce common truthy strings/booleans for the `facets` query flag. */
const toBool = ({ value }: { value: unknown }): boolean | undefined => {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
};

export class CatalogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  level?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  priceBand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  facets?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SuggestQueryDto {
  @IsString()
  @MaxLength(100)
  q!: string;
}

@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
@UseGuards(JwtAuthGuard)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /**
   * 014 + 047 — ranked, tenant-scoped, published-only course search with typo tolerance, facet filters and
   * (optional) live facet counts. The base 014 shape is preserved when `facets` is omitted.
   */
  @Get('courses')
  courses(@CurrentUser() user: Principal, @Query() q: CatalogQueryDto) {
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    const filters = {
      ...(q.level !== undefined ? { level: q.level } : {}),
      ...(q.language !== undefined ? { language: q.language } : {}),
      ...(q.priceBand !== undefined ? { priceBand: q.priceBand } : {}),
      ...(q.category !== undefined ? { category: q.category } : {}),
    };
    return this.catalog.searchCourses(user, {
      page,
      limit,
      ...(q.q !== undefined ? { q: q.q } : {}),
      ...(Object.keys(filters).length > 0 ? { filters } : {}),
      ...(q.facets !== undefined ? { facets: q.facets } : {}),
    });
  }

  /** 047 — typeahead suggestions; tenant- and visibility-scoped (FR-005). */
  @Get('suggest')
  suggest(@CurrentUser() user: Principal, @Query() q: SuggestQueryDto) {
    return this.catalog.suggest(user, q.q);
  }
}
