import { Body, Controller, Headers, HttpCode, Ip, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';
import { z } from 'zod';

import { Audit } from '../../../common/audit/audit.decorator';
import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import { CurrentTenantId } from '../../../common/tenant/tenant-context';
import { AppConfigService } from '../../../config/app-config.service';
import { Public } from '../../auth/presentation/public.decorator';
import { FederationService } from '../application/federation.service';
import { SignInStepUpService } from '../application/sign-in-step-up.service';

const requireTenant = (tenantId: string | undefined): string => {
  if (tenantId === undefined) {
    throw new ValidationFailedError('Organization context required', [
      { field: 'X-Org-Id', message: 'header is required' },
    ]);
  }
  return tenantId;
};

// Untrusted IdP callback bodies are validated with Zod at the boundary before the application layer
// (Art. XVIII). A malformed body fails closed with a generic validation error.
const OidcCallbackSchema = z.object({ code: z.string().min(1), state: z.string().min(1) });
const SamlAcsSchema = z.object({ SAMLResponse: z.string().min(1), RelayState: z.string().min(1) });
const LinkConfirmSchema = z.object({
  flowId: z.string().min(1),
  email: z.string().min(1),
  password: z.string().min(1),
});
// The MFA step-up body: the short-lived challenge token from a "second factor required" sign-in response,
// plus a current TOTP code OR an unused recovery code.
const MfaVerifySchema = z.object({
  challengeToken: z.string().min(1),
  code: z.string().min(1),
});

const parseOrReject = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationFailedError('Invalid request body', [
      { field: 'body', message: 'malformed' },
    ]);
  }
  return parsed.data;
};

/**
 * Public federated sign-in (040 FR-003/004/006). Rate-limited; the org context is the required `X-Org-Id`
 * header. Untrusted callback bodies are Zod-validated at the boundary. The generic `FEDERATION_FAILED`
 * refusal reveals nothing about why a sign-in failed. The single-use `FederationFlow` makes the callback
 * replay-safe, so no `Idempotency-Key` is needed.
 */
@ApiTags('federation')
@Public()
@Controller({ path: 'auth', version: '1' })
export class FederationSignInController {
  constructor(
    private readonly federation: FederationService,
    private readonly config: AppConfigService,
    private readonly stepUp: SignInStepUpService,
  ) {}

  @Post('federation/:providerId/start')
  @HttpCode(200)
  @RateLimit(20, 60)
  start(@CurrentTenantId() tenantId: string | undefined, @Param('providerId') providerId: string) {
    return this.federation.startSignIn(
      requireTenant(tenantId),
      providerId,
      this.config.federationCallbackBaseUrl,
    );
  }

  @Post('federation/:providerId/callback')
  @HttpCode(200)
  @RateLimit(20, 60)
  callback(
    @CurrentTenantId() tenantId: string | undefined,
    @Param('providerId') providerId: string,
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const dto = parseOrReject(OidcCallbackSchema, body);
    return this.federation.completeOidc(
      requireTenant(tenantId),
      providerId,
      dto,
      userAgent ?? null,
      ip || null,
      this.config.federationCallbackBaseUrl,
    );
  }

  @Post('saml/:providerId/acs')
  @HttpCode(200)
  @RateLimit(20, 60)
  acs(
    @CurrentTenantId() tenantId: string | undefined,
    @Param('providerId') providerId: string,
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const dto = parseOrReject(SamlAcsSchema, body);
    return this.federation.completeSaml(
      requireTenant(tenantId),
      providerId,
      { samlResponse: dto.SAMLResponse, relayState: dto.RelayState },
      userAgent ?? null,
      ip || null,
    );
  }

  /**
   * MFA step-up (040 FR-009): the public second step after a sign-in (password OR federated) returned a
   * "second factor required" challenge. Validates the short-lived challenge token + a TOTP/recovery code and
   * ONLY THEN issues the full access+refresh session (via the 008 AuthService). Fails closed on a
   * wrong/expired challenge or code. No JwtAuthGuard — the member is not yet authenticated; the challenge
   * token IS the proof of the passed first factor. Rate-limited to resist second-factor guessing (FR-014).
   */
  @Post('mfa/verify')
  @HttpCode(200)
  @RateLimit(10, 60)
  @Audit('auth.mfa_step_up')
  verifyMfa(@Body() body: unknown, @Ip() ip: string, @Headers('user-agent') userAgent?: string) {
    const dto = parseOrReject(MfaVerifySchema, body);
    return this.stepUp.verify(dto.challengeToken, dto.code, userAgent ?? null, ip || null);
  }

  @Post('federation/link/confirm')
  @HttpCode(200)
  @RateLimit(10, 60)
  confirmLink(
    @CurrentTenantId() tenantId: string | undefined,
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    const dto = parseOrReject(LinkConfirmSchema, body);
    return this.federation.confirmLinkProof(
      requireTenant(tenantId),
      dto,
      userAgent ?? null,
      ip || null,
    );
  }
}
