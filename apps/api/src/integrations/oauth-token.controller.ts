import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppException } from '../common/app.exception.js';
import { Public } from '../common/decorators/public.decorator.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { TokenService } from '../auth/token.service.js';
import { MachineAuthService } from './machine-auth.service.js';
import { OAuthTokenDto, oauthTokenRequestSchema } from './dto/oauth.dto.js';

/**
 * T025 — the OAuth client-credentials token endpoint (feature 019, US1;
 * contracts/public-api-auth.md). PUBLIC (no session — a machine calls it). The
 * body is Zod-validated BEFORE any logic (Article XVII); the OAUTH_CLIENT
 * credential is verified by client_id + client_secret; a short-lived JWT carrying
 * credentialId + org is minted. The secret never appears in the response or logs.
 */
@ApiTags('integrations')
@Controller('oauth')
export class OAuthTokenController {
  constructor(
    private readonly machineAuth: MachineAuthService,
    private readonly tokens: TokenService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Public()
  @Post('token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'OAuth client-credentials grant (machine auth → public-API JWT)',
  })
  @ApiOkResponse({ type: OAuthTokenDto })
  async token(@Body() body: unknown): Promise<OAuthTokenDto> {
    const parsed = oauthTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Invalid token request',
      );
    }
    const credential = await this.machineAuth.verifyOAuthClient(
      parsed.data.client_id,
      parsed.data.client_secret,
    );
    const ttl = this.env.oauthTokenTtlSec;
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const accessToken = await this.tokens.signPublicApiToken(
      { credentialId: credential.id, org: credential.organizationId },
      expiresAt,
    );
    return { access_token: accessToken, token_type: 'Bearer', expires_in: ttl };
  }
}
