import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ConsentService } from '../application/consent.service';
import { RecordConsentDto } from './consent.dto';

@ApiTags('consent')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ConsentController {
  constructor(private readonly consent: ConsentService) {}

  @Get('consent-purposes')
  purposes(@CurrentUser() user: Principal) {
    return this.consent.listPurposes(user.tenantId);
  }

  @Get('consents/me')
  mine(@CurrentUser() user: Principal) {
    return this.consent.listMine(user.tenantId, user.accountId);
  }

  @Post('consents')
  @HttpCode(201)
  @RateLimit(30, 60)
  async record(@CurrentUser() user: Principal, @Body() dto: RecordConsentDto) {
    await this.consent.record(
      user.tenantId,
      user.accountId,
      dto.purpose,
      dto.granted,
      dto.evidence ?? {},
      dto.basis,
    );
    return { recorded: true };
  }

  @Post('consents/:purpose/withdraw')
  @HttpCode(200)
  @RateLimit(30, 60)
  async withdraw(@CurrentUser() user: Principal, @Param('purpose') purpose: string) {
    await this.consent.record(user.tenantId, user.accountId, purpose, false, {
      via: 'withdraw-endpoint',
    });
    return { withdrawn: true };
  }
}
