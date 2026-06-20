import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Req,
} from '@nestjs/common';
import { Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { AppException } from '../common/app.exception.js';
import { SsoLoginService } from './sso-login.service.js';
import { ssoCallbackSchema } from './dto/scim.dto.js';

function userAgentOf(req: Request): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 255) : null;
}

/**
 * T017 (feature 032) — the @Public SSO login boundary (US1). A verified assertion mints a
 * NORMAL session + access token and returns the SAME shape as /auth/signin (no new token
 * purpose, no privilege outside the matrix — FR-004). Zod-validated BEFORE any logic; the
 * service owns assertion verification (behind the IdentityProviderPort) and resolves the org
 * from the verified email's domain (RAW client — never client-asserted). A refused login →
 * 401 SSO_LOGIN_DENIED (audited sso.login_denied, NO account side-effect).
 */
@ApiTags('sso')
@Controller('auth/sso')
export class SsoCallbackController {
  constructor(private readonly login: SsoLoginService) {}

  @Public()
  @Post('callback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'SSO login (JIT) — verify assertion, provision, return the /auth/signin contract' })
  @ApiOkResponse({ description: 'The /auth/signin token-pair contract.' })
  async callback(
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<Record<string, unknown>> {
    const parsed = ssoCallbackSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SSO_VALIDATION_FAILED',
        'SSO callback payload failed validation',
      );
    }
    const result = await this.login.login(
      {
        assertion: parsed.data.assertion,
        ...(parsed.data.connectionId !== undefined
          ? { connectionId: parsed.data.connectionId }
          : {}),
      },
      userAgentOf(req),
    );
    return { ...result };
  }
}
