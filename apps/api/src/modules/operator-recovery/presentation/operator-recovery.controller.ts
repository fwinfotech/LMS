import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { OperatorRecoveryService } from '../application/operator-recovery.service';
import { BulkIdsDto, PlaceHoldDto, ReleaseHoldDto, ResolveDto } from './operator-recovery.dto';
import { RecoveryOperatorGuard } from './recovery-operator.guard';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const parseLimit = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
};
const parsePage = (raw: string | undefined, fallback: number): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * Operator recovery console (053, FR-001..016). Every route requires a valid token AND the platform-
 * operator authority (`RecoveryOperatorGuard` → `assertOperator`, 403 fail-closed). The principal supplies
 * tenant + actor; `Idempotency-Key` on POSTs is honored globally by the IdempotencyInterceptor (Art. X);
 * typed errors map 403/404/409/422 via the global domain-error filter. Operator-grant administration lives
 * on a separate controller gated to member-managers (so the authority can be bootstrapped).
 */
@ApiTags('operator-recovery')
@Controller({ path: 'operator-recovery', version: '1' })
@UseGuards(JwtAuthGuard, RecoveryOperatorGuard)
export class OperatorRecoveryController {
  constructor(private readonly recovery: OperatorRecoveryService) {}

  // ── P1: dead-letter ───────────────────────────────────────────────────────────────────────────────

  @Get('dead-letter')
  listDeadLetter(
    @CurrentUser() user: Principal,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('resolved') resolved?: string,
  ) {
    return this.recovery.listDeadLetter(
      user,
      { ...(cursor ? { cursor } : {}), limit: parseLimit(limit) },
      { resolved: resolved === 'true' },
    );
  }

  @Post('dead-letter/:id/replay')
  @HttpCode(202)
  replay(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.recovery.replay(user, id);
  }

  @Post('dead-letter/replay')
  @HttpCode(200)
  bulkReplay(@CurrentUser() user: Principal, @Body() body: BulkIdsDto) {
    return this.recovery.bulkReplay(user, body.ids).then((results) => ({ results }));
  }

  @Post('dead-letter/:id/resolve')
  @HttpCode(200)
  resolve(@CurrentUser() user: Principal, @Param('id') id: string, @Body() body: ResolveDto) {
    return this.recovery.resolveUnresolvable(user, id, body.resolution, body.reasonCode);
  }

  // ── P2: webhook re-send ────────────────────────────────────────────────────────────────────────────

  @Get('webhooks/deliveries')
  listDeliveries(
    @CurrentUser() user: Principal,
    @Query('endpointId') endpointId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.recovery.listParkedDeliveries(
      user,
      { ...(cursor ? { cursor } : {}), limit: parseLimit(limit) },
      { ...(endpointId ? { endpointId } : {}) },
    );
  }

  @Post('webhooks/deliveries/:id/resend')
  @HttpCode(202)
  resend(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.recovery.resend(user, id);
  }

  @Post('webhooks/deliveries/resend')
  @HttpCode(200)
  bulkResend(@CurrentUser() user: Principal, @Body() body: BulkIdsDto) {
    return this.recovery.bulkResend(user, body.ids).then((results) => ({ results }));
  }

  // ── P3: recoverable requests & legal holds ──────────────────────────────────────────────────────────

  @Get('requests')
  listRequests(
    @CurrentUser() user: Principal,
    @Query('kind') kind?: string,
    @Query('state') state?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.recovery.listRequests(
      user,
      { ...(cursor ? { cursor } : {}), limit: parseLimit(limit) },
      {
        ...(kind === 'export' || kind === 'erasure' ? { kind } : {}),
        ...(state ? { state } : {}),
      },
    );
  }

  @Post('requests/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.recovery.retryRequest(user, id);
  }

  @Post('legal-holds')
  @HttpCode(201)
  placeHold(@CurrentUser() user: Principal, @Body() body: PlaceHoldDto) {
    return this.recovery.placeHold(user, body.subjectId, body.reasonCode);
  }

  @Post('legal-holds/:id/release')
  @HttpCode(200)
  releaseHold(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() _body: ReleaseHoldDto,
  ) {
    return this.recovery.releaseHold(user, id);
  }

  @Get('legal-holds')
  listHolds(
    @CurrentUser() user: Principal,
    @Query('subjectId') subjectId?: string,
    @Query('active') active?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.recovery.listHolds(user, {
      ...(subjectId ? { subjectId } : {}),
      ...(active === 'true' ? { active: true } : active === 'false' ? { active: false } : {}),
      page: parsePage(page, DEFAULT_PAGE),
      pageSize: Math.min(parsePage(pageSize, DEFAULT_PAGE_SIZE), MAX_LIMIT),
    });
  }
}
