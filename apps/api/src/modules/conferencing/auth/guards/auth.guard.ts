import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PrismaClient } from '@repo/database';

import { AppException } from '../../common/app.exception';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { isConferencingRoute } from '../../common/is-conferencing-route';
import type { ActorRequest } from '../../common/request-actor';
import { CORRELATION_ID_HEADER } from '../../correlation-id.middleware';
import { PRISMA } from '../../database/database.module';
import { conferencingNativeFallbackEnabled, resolveLmsConferencingActor } from '../lms-bridge';
import { SessionService } from '../session.service';
import { TokenService } from '../token.service';

/**
 * T025 — global AuthGuard (research R7/R8). Verifies the access JWT, then
 * loads session + account + ACTIVE membership from Postgres on EVERY request
 * (DB-authoritative — what makes FR-011 revocation and FR-016 role changes
 * effective immediately, with zero token-invalidation machinery).
 * `@Public()` bypasses for the enumerated public routes only.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    // M4 fold: this VideoMeet guard is global in the merged process but must only
    // act on conferencing routes; Lumen routes use Lumen's own auth stack.
    if (!isConferencingRoute(request)) return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    // Feature 019: the MachineAuthGuard runs first and may have already resolved a
    // machine-credential actor (the public-API path). Don't re-authenticate it as a
    // human session — the synthetic actor feeds the UNCHANGED PermissionsGuard.
    if (request.actor !== undefined) return true;
    const unauthorized = (): AppException =>
      new AppException(HttpStatus.UNAUTHORIZED, 'INVALID_TOKEN', 'Authentication required');

    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw unauthorized();
    }
    const token = header.slice(7);
    const correlationHeader = request.headers[CORRELATION_ID_HEADER];
    const correlationId = typeof correlationHeader === 'string' ? correlationHeader : '';

    // Native VideoMeet session path — gated by the 075 cutover flag (default ON). When
    // AUTH_CONFERENCING_NATIVE_FALLBACK=0 it is RETIRED and only the LMS bridge authenticates humans.
    // The vmk_/OAuth machine path (earlier MachineAuthGuard) + SCIM are intentionally outside this gate.
    if (conferencingNativeFallbackEnabled()) {
      const payload = await this.tokens.verifyAccessToken(token);
      if (payload !== null) {
        // DB authority: session must still be live and the account present.
        const session = await this.prisma.vmSession.findUnique({
          where: { id: payload.sid },
          include: {
            account: {
              include: {
                memberships: {
                  where: { status: 'ACTIVE' },
                  include: { organization: true },
                },
              },
            },
          },
        });
        if (session === null || session.accountId !== payload.sub || !this.sessions.isActive(session)) {
          throw unauthorized();
        }

        const { memberships, ...account } = session.account;
        request.actor = {
          accountId: account.id,
          sessionId: session.id,
          account,
          membership: memberships[0] ?? null,
          correlationId,
        };
        return true;
      }
    }

    // 075 LMS unified-login bridge: the token isn't a VideoMeet session token — try it as an LMS access
    // token + a `conferencing` identity link. Additive; the org role still comes from the DB membership.
    const lmsActor = await resolveLmsConferencingActor(token, this.prisma, correlationId);
    if (lmsActor !== null) {
      request.actor = lmsActor;
      return true;
    }
    throw unauthorized();
  }
}
