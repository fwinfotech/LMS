import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { LegalHoldService } from '../application/legal-hold.service';
import { PlaceLegalHoldDto } from './legal-hold.dto';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const parsePage = (raw: string | undefined, fallback: number): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * Legal-hold management (037, FR-010/011/016). Org-scoped compliance authority is enforced in the
 * application layer (`LegalHoldService` → 403). `Idempotency-Key` on the POSTs is handled globally by
 * the IdempotencyInterceptor (Art. X). Typed errors map 403/409/404/422.
 */
@ApiTags('legal-holds')
@Controller({ path: 'legal-holds', version: '1' })
@UseGuards(JwtAuthGuard)
export class LegalHoldController {
  constructor(private readonly holds: LegalHoldService) {}

  @Post()
  @HttpCode(201)
  @RateLimit(20, 60)
  place(@CurrentUser() user: Principal, @Body() body: PlaceLegalHoldDto) {
    return this.holds.place(user, body.subjectId, body.reason);
  }

  @Post(':id/lift')
  @HttpCode(200)
  @RateLimit(20, 60)
  lift(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.holds.lift(user, id);
  }

  @Get()
  list(
    @CurrentUser() user: Principal,
    @Query('subjectId') subjectId?: string,
    @Query('active') active?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const size = Math.min(parsePage(pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
    return this.holds.list(user, {
      ...(subjectId !== undefined ? { subjectId } : {}),
      ...(active === 'true' ? { active: true } : active === 'false' ? { active: false } : {}),
      page: parsePage(page, DEFAULT_PAGE),
      pageSize: size,
    });
  }
}
