import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  IsBooleanString,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
} from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CouponsService } from '../application/coupons.service';
import { CouponStackingError } from '../domain/errors';
import type { CouponScope } from '../domain/ports';

class CreateCouponDto {
  @IsString() @MinLength(1) code!: string;
  @IsIn(['percent', 'fixed']) kind!: 'percent' | 'fixed';
  @IsOptional() @IsInt() @Min(1) @Max(10000) percentBps?: number;
  @IsOptional() @IsInt() @Min(1) amountCents?: number;
  @IsOptional() @IsString() currency?: string;
  @IsIn(['any', 'course', 'category']) scope!: CouponScope;
  @IsOptional() @IsUUID() courseId?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @IsInt() @Min(1) maxRedemptions?: number;
  @IsOptional() @IsInt() @Min(1) maxPerLearner?: number;
}

class ListCouponsQueryDto {
  @IsOptional() @IsBooleanString() active?: string;
  @IsOptional() @IsIn(['any', 'course', 'category']) scope?: CouponScope;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) pageSize?: number;
}

class ApplyCouponDto {
  @IsString() @MinLength(1) code!: string;
  // A SECOND code field would attempt stacking; the DTO accepts one code, and an explicit `replace=false`
  // with an already-applied code is the stacking refusal the spec names (FR-005).
  @IsOptional() @IsString() secondCode?: string;
}

@ApiTags('coupons')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Post('coupons')
  create(@CurrentUser() user: Principal, @Body() dto: CreateCouponDto) {
    return this.coupons.createCoupon(user, {
      code: dto.code,
      kind: dto.kind,
      ...(dto.percentBps !== undefined ? { percentBps: dto.percentBps } : {}),
      ...(dto.amountCents !== undefined ? { amountCents: dto.amountCents } : {}),
      ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
      scope: dto.scope,
      ...(dto.courseId !== undefined ? { courseId: dto.courseId } : {}),
      ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
      ...(dto.expiresAt !== undefined ? { expiresAt: dto.expiresAt } : {}),
      ...(dto.maxRedemptions !== undefined ? { maxRedemptions: dto.maxRedemptions } : {}),
      ...(dto.maxPerLearner !== undefined ? { maxPerLearner: dto.maxPerLearner } : {}),
    });
  }

  @Get('coupons')
  list(@CurrentUser() user: Principal, @Query() q: ListCouponsQueryDto) {
    return this.coupons.listCoupons(user, {
      ...(q.active !== undefined ? { active: q.active === 'true' } : {}),
      ...(q.scope !== undefined ? { scope: q.scope } : {}),
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 20,
    });
  }

  @Post('billing/courses/:courseId/checkout/coupon')
  @HttpCode(200)
  apply(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: ApplyCouponDto,
  ) {
    // No stacking (FR-005): a body carrying two distinct codes is refused with the named reason.
    if (dto.secondCode !== undefined && dto.secondCode !== dto.code) {
      throw new CouponStackingError();
    }
    return this.coupons.applyToCheckout(user, courseId, dto.code);
  }

  @Delete('billing/courses/:courseId/checkout/coupon')
  remove(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.coupons.removeFromCheckout(user, courseId);
  }
}
