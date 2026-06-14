import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import { CurrentTenantId } from '../../../common/tenant/tenant-context';
import { AuthService } from '../application/auth.service';
import type { Principal } from '../application/policy.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './auth.dto';
import { CurrentUser } from './current-user.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

const requireTenant = (tenantId: string | undefined): string => {
  if (tenantId === undefined) {
    throw new ValidationFailedError('Organization context required', [
      { field: 'X-Org-Id', message: 'header is required' },
    ]);
  }
  return tenantId;
};

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @RateLimit(10, 60)
  register(@CurrentTenantId() tenantId: string | undefined, @Body() dto: RegisterDto) {
    return this.auth.register(requireTenant(tenantId), dto.email, dto.password);
  }

  @Post('verify-email')
  @HttpCode(200)
  @RateLimit(20, 60)
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    await this.auth.verifyEmail(dto.token);
    return { verified: true };
  }

  @Post('login')
  @HttpCode(200)
  @RateLimit(10, 60)
  login(
    @CurrentTenantId() tenantId: string | undefined,
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.login(
      requireTenant(tenantId),
      dto.email,
      dto.password,
      userAgent ?? null,
      ip || null,
    );
  }

  @Post('refresh')
  @HttpCode(200)
  @RateLimit(30, 60)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @Post('forgot-password')
  @HttpCode(202)
  @RateLimit(5, 60)
  async forgotPassword(
    @CurrentTenantId() tenantId: string | undefined,
    @Body() dto: ForgotPasswordDto,
  ) {
    // Always 202 to avoid account enumeration; the token is returned only for dev/test wiring.
    return this.auth.forgotPassword(requireTenant(tenantId), dto.email);
  }

  @Post('reset-password')
  @HttpCode(200)
  @RateLimit(5, 60)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    await this.auth.resetPassword(dto.token, dto.newPassword);
    return { reset: true };
  }

  // --- authenticated session management ---
  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  listSessions(@CurrentUser() user: Principal) {
    return this.auth.listSessions(user, null);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async revokeSession(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.auth.revokeSession(user, id);
  }

  @Post('sessions/revoke-all')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async revokeAll(@CurrentUser() user: Principal) {
    await this.auth.revokeAllSessions(user);
  }
}
