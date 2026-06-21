import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

/**
 * Cursor pagination conventions (contracts/README.md): `?limit=` (default 25,
 * max 100) `&cursor=`; responses `{ items, nextCursor }`. The cursor is the
 * id of the last row of the previous page (stable createdAt DESC, id DESC
 * ordering via Prisma cursor pagination).
 */
export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

export class CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'number', default: DEFAULT_PAGE_LIMIT, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  cursor?: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Builds a page from `limit + 1` fetched rows: the extra row signals another
 * page and supplies the cursor.
 */
export function buildPage<TRow extends { id: string }, TView>(
  rows: TRow[],
  limit: number,
  toView: (row: TRow) => TView,
): Page<TView> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  return {
    items: pageRows.map(toView),
    nextCursor: hasMore && lastRow !== undefined ? lastRow.id : null,
  };
}

export function pageLimit(limit: number | undefined): number {
  return limit ?? DEFAULT_PAGE_LIMIT;
}
