import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CancellationService } from '../cancellation/application/cancellation.service';
import { BillingConfigService } from '../config/application/billing-config.service';
import { RefundService } from '../refund/application/refund.service';

class RefundDto {
  @IsOptional() @IsInt() @Min(1) amountCents?: number;
  @IsOptional() @IsString() @MinLength(1) reason?: string;
  @IsOptional() @IsString() providerRef?: string;
}

class CancelDto {
  @IsOptional() @IsIn(['end_of_period', 'immediate']) policy?: 'end_of_period' | 'immediate';
  @IsOptional() @IsBoolean() refundUnused?: boolean;
}

class BillingConfigDto {
  @IsOptional() @IsInt() @Min(1) graceDays?: number;
  @IsOptional() @IsArray() @IsInt({ each: true }) retryDaysOffsets?: number[];
  @IsOptional() @IsIn(['end_of_period', 'immediate']) defaultCancelPolicy?:
    | 'end_of_period'
    | 'immediate';
  @IsOptional() @IsBoolean() selfServiceRefundEnabled?: boolean;
  @IsOptional() @IsBoolean() cancelDayConsumed?: boolean;
  @IsOptional() @IsInt() @Min(0) renewalLeadDays?: number;
}

/**
 * The 042 money-lifecycle HTTP surface (Art. X/XII). Refund (admin-only; Idempotency-Key → refundIntentKey
 * required), the payment refund summary (owner/admin), subscription cancel (learner end-of-period or admin
 * immediate; Idempotency-Key on the immediate-refunding variant), and the per-org billing config (admin).
 * Thin controller: all rules live in the application services. Never logs card/provider secrets.
 */
@ApiTags('billing')
@Controller({ path: 'billing', version: '1' })
@UseGuards(JwtAuthGuard)
export class BillingLifecycleController {
  constructor(
    private readonly refunds: RefundService,
    private readonly cancellations: CancellationService,
    private readonly config: BillingConfigService,
  ) {}

  @Post('payments/:paymentId/refund')
  @HttpCode(201)
  refund(
    @CurrentUser() user: Principal,
    @Param('paymentId') paymentId: string,
    @Body() dto: RefundDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (!idempotencyKey || idempotencyKey.length === 0) {
      throw new ValidationFailedError('An Idempotency-Key header is required for a refund', [
        { field: 'Idempotency-Key', message: 'required' },
      ]);
    }
    return this.refunds.refund(user, {
      paymentId,
      refundIntentKey: idempotencyKey,
      ...(dto.amountCents !== undefined ? { amountCents: dto.amountCents } : {}),
      ...(dto.reason !== undefined ? { reason: dto.reason } : {}),
      ...(dto.providerRef !== undefined ? { providerRef: dto.providerRef } : {}),
    });
  }

  @Get('payments/:paymentId/refunds')
  listRefunds(@CurrentUser() user: Principal, @Param('paymentId') paymentId: string) {
    return this.refunds.summary(user, paymentId);
  }

  @Post('subscriptions/:subscriptionId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: Principal,
    @Param('subscriptionId') subscriptionId: string,
    @Body() dto: CancelDto,
  ) {
    return this.cancellations.cancel(user, subscriptionId, {
      ...(dto.policy !== undefined ? { policy: dto.policy } : {}),
      ...(dto.refundUnused !== undefined ? { refundUnused: dto.refundUnused } : {}),
    });
  }

  @Get('config')
  getConfig(@CurrentUser() user: Principal) {
    return this.config.get(user);
  }

  @Put('config')
  @HttpCode(200)
  updateConfig(@CurrentUser() user: Principal, @Body() dto: BillingConfigDto) {
    return this.config.update(user, dto);
  }
}
