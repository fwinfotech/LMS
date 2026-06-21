import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { CouponsService } from './coupons.service.js';
import {
  CouponCatalogDto,
  CouponRedemptionDto,
  CouponRedemptionListDto,
  RedeemCouponDto,
} from './dto/usage-views.dto.js';

/**
 * Feature 040 (T013) — the coupon surface (FR-007). POST redeems a coupon for the org
 * (billing:manage, MFA-gated, audited coupon.redeemed; a double-redeem → 409); GET catalog +
 * GET redemptions are read-gated (billing:read). A foreign org's redemption → invisible by the
 * tenant scope. Redemptions are append-only — there is NO mutate/delete route. Reuses
 * billing:read / billing:manage — NO new permission.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/coupons')
export class CouponsController {
  constructor(private readonly service: CouponsService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('catalog')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the active platform coupon catalog' })
  @ApiOkResponse({ type: CouponCatalogDto })
  async catalog(): Promise<CouponCatalogDto> {
    return this.service.getCatalog();
  }

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get('redemptions')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List this org's coupon redemptions (newest first)" })
  @ApiOkResponse({ type: CouponRedemptionListDto })
  async redemptions(): Promise<CouponRedemptionListDto> {
    return this.service.listRedemptions();
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Post('redeem')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Redeem a coupon for the org (idempotent; double-redeem → 409)' })
  @ApiCreatedResponse({ type: CouponRedemptionDto })
  async redeem(
    @Req() request: ActorRequest,
    @Body() dto: RedeemCouponDto,
  ): Promise<CouponRedemptionDto> {
    return this.service.redeem(dto.code, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('coupon redeem reached without an authenticated account');
  }
  return accountId;
}
