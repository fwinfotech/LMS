import {
  Body,
  Controller,

  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppException } from '../common/app.exception.js';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { AuthService, type TokenPairResult } from './auth.service.js';
import {
  EmptyResponseDto,
  ForgotPasswordRequestDto,
  MfaChallengeRequestDto,
  RefreshRequestDto,
  ResendVerificationRequestDto,
  ResetPasswordRequestDto,
  ResetPasswordResponseDto,
  SignInRequestDto,
  SignInResponseDto,
  SignupRequestDto,
  SignupResponseDto,
  TokenPairDto,
  VerifyEmailRequestDto,
  VerifyEmailResponseDto,
} from './dto/auth.dto.js';

const REFRESH_COOKIE = 'videomeet_refresh';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

function userAgentOf(req: Request): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 255) : null;
}

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/auth/refresh',
  });
}

function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return undefined;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === REFRESH_COOKIE) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/** Contract: specs/001-identity-orgs-access/contracts/auth.md */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('signup')
  @ApiOperation({ summary: 'Create an account and record terms acceptance (FR-001/FR-041)' })
  @ApiCreatedResponse({ type: SignupResponseDto })
  async signup(
    @Body() dto: SignupRequestDto,
    @Req() req: Request,
  ): Promise<SignupResponseDto> {
    const account = await this.auth.signup(dto, correlationOf(req));
    return { account };
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Consume a single-use email verification token' })
  @ApiOkResponse({ type: VerifyEmailResponseDto })
  async verifyEmail(
    @Body() dto: VerifyEmailRequestDto,
    @Req() req: Request,
  ): Promise<VerifyEmailResponseDto> {
    return this.auth.verifyEmail(dto.token, correlationOf(req));
  }

  @Public()
  @Post('verify-email/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Re-send the verification email (202 always — no enumeration)' })
  @ApiOkResponse({ type: EmptyResponseDto })
  async resendVerification(
    @Body() dto: ResendVerificationRequestDto,
  ): Promise<EmptyResponseDto> {
    await this.auth.resendVerification(dto.email);
    return {};
  }

  @Public()
  @Post('signin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Password step of sign-in (FR-003/FR-029)' })
  @ApiOkResponse({ type: SignInResponseDto })
  async signin(
    @Body() dto: SignInRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignInResponseDto> {
    const result = await this.auth.signin(
      dto,
      userAgentOf(req),
      correlationOf(req),
    );
    if (result.status === 'ok') {
      setRefreshCookie(res, result.refreshToken);
    }
    return result;
  }

  @Public()
  @Post('mfa/challenge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Second factor: TOTP code or one unused recovery code (FR-029/FR-030)' })
  @ApiOkResponse({ type: SignInResponseDto })
  async mfaChallenge(
    @Body() dto: MfaChallengeRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignInResponseDto> {
    if (dto.code === undefined && dto.recoveryCode === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Provide either code or recoveryCode',
      );
    }
    const result = await this.auth.mfaChallenge(
      dto,
      userAgentOf(req),
      correlationOf(req),
    );
    setRefreshCookie(res, result.refreshToken);
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate the refresh token (reuse revokes the session — research R7)' })
  @ApiOkResponse({ type: TokenPairDto })
  async refresh(
    @Body() dto: RefreshRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TokenPairResult> {
    const raw = dto.refreshToken ?? readRefreshCookie(req);
    if (raw === undefined) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Refresh token is invalid, expired, or revoked',
      );
    }
    const pair = await this.auth.refresh(raw, correlationOf(req));
    setRefreshCookie(res, pair.refreshToken);
    return pair;
  }

  @SelfService()
  @Post('signout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke the current session' })
  @ApiNoContentResponse()
  async signout(
    @CurrentActor() actor: RequestActor,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.signout(
      actor.accountId,
      actor.sessionId,
      actor.correlationId,
    );
    res.clearCookie(REFRESH_COOKIE, { path: '/auth/refresh' });
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Request a single-use 60-min reset link (202 always — FR-004)' })
  @ApiOkResponse({ type: EmptyResponseDto })
  async forgotPassword(
    @Body() dto: ForgotPasswordRequestDto,
    @Req() req: Request,
  ): Promise<EmptyResponseDto> {
    await this.auth.forgotPassword(dto.email, correlationOf(req));
    return {};
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete a password reset (ends all sessions; never bypasses MFA)' })
  @ApiOkResponse({ type: ResetPasswordResponseDto })
  async resetPassword(
    @Body() dto: ResetPasswordRequestDto,
    @Req() req: Request,
  ): Promise<ResetPasswordResponseDto> {
    return this.auth.resetPassword(
      dto.token,
      dto.newPassword,
      correlationOf(req),
    );
  }
}
