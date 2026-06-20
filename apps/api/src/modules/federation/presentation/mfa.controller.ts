import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Ip,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Audit } from '../../../common/audit/audit.decorator';
import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import { AuthService } from '../../auth/application/auth.service';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { FederationService } from '../application/federation.service';
import { MfaService } from '../application/mfa.service';
import { MfaCodeDto } from './mfa.dto';

/**
 * Second-factor (TOTP) management + sign-in challenge (040 FR-008/009/010). All routes require the 008
 * `JwtAuthGuard`. Enroll/confirm/regenerate are non-idempotent (the contract calls for an Idempotency-Key
 * header; the global idempotency interceptor honours it). Recovery codes are shown exactly once at
 * confirm/regenerate and never again; `GET recovery-codes` returns the COUNT only (never the codes).
 */
@ApiTags('mfa')
@Controller({ path: 'auth/mfa', version: '1' })
@UseGuards(JwtAuthGuard)
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly federation: FederationService,
    private readonly auth: AuthService,
  ) {}

  @Post('enroll')
  @HttpCode(200)
  @Audit('mfa.enroll_started')
  enroll(@CurrentUser() user: Principal) {
    return this.mfa.enroll(user, user.accountId);
  }

  @Post('confirm')
  @HttpCode(200)
  @RateLimit(10, 60)
  @Audit('mfa.enrolled')
  confirm(@CurrentUser() user: Principal, @Body() dto: MfaCodeDto) {
    return this.mfa.confirm(user, dto.code);
  }

  @Post('challenge')
  @HttpCode(200)
  @RateLimit(10, 60)
  @Audit('mfa.challenge')
  async challenge(
    @CurrentUser() user: Principal,
    @Body() dto: MfaCodeDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.mfa.challenge(user, dto.code); // throws INVALID_MFA_CODE on failure
    // A passed second factor completes the sign-in: issue a fresh session via the 008 AuthService.
    return this.auth.issueSessionForAccount(
      user.tenantId,
      user.accountId,
      userAgent ?? null,
      ip || null,
      'mfa_challenge',
    );
  }

  @Delete()
  @HttpCode(204)
  @Audit('mfa.removed')
  async remove(@CurrentUser() user: Principal) {
    const hasPassword = await this.federation.accountHasPassword(user);
    await this.mfa.remove(user, hasPassword);
  }

  @Post('recovery-codes/regenerate')
  @HttpCode(200)
  @RateLimit(5, 60)
  @Audit('mfa.recovery_codes_regenerated')
  regenerate(@CurrentUser() user: Principal) {
    return this.mfa.regenerateRecoveryCodes(user);
  }

  @Get('recovery-codes')
  async remaining(@CurrentUser() user: Principal) {
    return { remaining: await this.mfa.remainingRecoveryCodes(user) };
  }
}
