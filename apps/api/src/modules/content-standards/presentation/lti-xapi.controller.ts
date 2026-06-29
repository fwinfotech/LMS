import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type Clock, UnauthorizedError } from '@repo/shared-kernel';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import { CLOCK } from '../../../common/tokens';
import { Public } from '../../auth/presentation/public.decorator';
import { ContentStandardsService } from '../application/content-standards.service';
import { LRS_CREDENTIAL_PORT } from '../content-standards.tokens';
import { LtiLaunchSchema, LtiLoginSchema } from '../domain/external-schemas';
import type { LrsCredentialPort } from '../domain/ports';

const bearer = (auth: string | undefined): string => {
  if (auth === undefined || !auth.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing bearer credential');
  }
  return auth.slice(7);
};

/**
 * 052 untrusted-external boundary (Art. XVIII). xAPI LRS, LTI OIDC login/launch, Deep Linking response,
 * and AGS score. No JwtAuthGuard — each is authenticated by its own credential (LRS HMAC token / launch
 * state+nonce / tool JWT). Every payload is Zod-validated in the service before any write; a forged or
 * malformed message is rejected and nothing is written to progress or grades (INV-5).
 */
@ApiTags('content-standards')
@Public()
@Controller({ version: '1' })
export class LtiXapiController {
  constructor(
    private readonly service: ContentStandardsService,
    @Inject(LRS_CREDENTIAL_PORT) private readonly lrs: LrsCredentialPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Post('xapi/statements')
  @HttpCode(200)
  @RateLimit(240, 60)
  async xapi(
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ): Promise<[string]> {
    const claims = this.lrs.verify(bearer(auth), this.clock.now());
    if (!claims) throw new UnauthorizedError('Invalid LRS credential');
    const result = await this.service.ingestStatement(
      { tenantId: claims.tenantId, learnerId: claims.learnerId, role: 'learner' },
      claims.sessionId,
      body,
    );
    return [result.id];
  }

  @Get('lti/login')
  @HttpCode(200)
  @RateLimit(60, 60)
  loginGet(@Query() query: Record<string, unknown>) {
    return this.login(query);
  }

  @Post('lti/login')
  @HttpCode(200)
  @RateLimit(60, 60)
  loginPost(@Body() body: Record<string, unknown>) {
    return this.login(body);
  }

  private login(params: Record<string, unknown>) {
    const parsed = LtiLoginSchema.safeParse(params);
    if (!parsed.success) throw new UnauthorizedError('Invalid login params');
    // NOTE: the OIDC login initiation is learner-authenticated upstream; the placement+learner are bound
    // when the (authenticated) learner calls initiateLaunch. The public login endpoint only echoes the
    // initiation parameters back to the tool, never minting identity from the untrusted caller.
    return { ok: true, placementId: parsed.data.placementId };
  }

  @Post('lti/launch')
  @HttpCode(200)
  @RateLimit(60, 60)
  async launch(@Body() body: unknown) {
    const parsed = LtiLaunchSchema.safeParse(body);
    if (!parsed.success) throw new UnauthorizedError('Invalid launch params');
    return this.service.issueLaunch({ state: parsed.data.state, nonce: parsed.data.nonce });
  }

  @Post('lti/deep-linking/response')
  @HttpCode(200)
  @RateLimit(60, 60)
  deepLinkResponse() {
    // Deep-linking responses are accepted via the authenticated authoring route
    // (POST /v1/tool-placements/:placementId/deep-link); this public callback is a deferred stub.
    return { ok: true };
  }

  @Post('lti/ags/line-items/:lineItemId/scores')
  @HttpCode(200)
  @RateLimit(120, 60)
  async agsScore(
    @Param('lineItemId') lineItemId: string,
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    await this.service.acceptAgsScore(lineItemId, body, { token: bearer(auth) });
    return { ok: true };
  }
}
