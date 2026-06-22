import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { isConferencingRoute } from '../common/is-conferencing-route';
import type { ActorRequest } from '../common/request-actor';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware';
import { MachineAuthService } from './machine-auth.service';

/**
 * T024 — the MachineAuthGuard (feature 019, US1). Runs BEFORE the AuthGuard in
 * the global chain. When the request carries a machine credential (a `vmk_`-
 * prefixed bearer = API key, or any other bearer it tries as a public-API OAuth
 * JWT), it resolves the synthetic RequestActor via MachineAuthService and sets
 * `request.actor`. The AuthGuard then short-circuits (an actor is already set) and
 * the UNCHANGED PermissionsGuard authorizes the call exactly as for a human of the
 * mapped role — the public API IS the existing contract, no per-endpoint change.
 *
 * A human session bearer (a non-`vmk_` JWT that is not a valid public-API token)
 * falls through to the AuthGuard untouched. A `vmk_` key that fails resolution
 * throws the typed 401 (default-deny). `@Public()` routes (signup, inbound
 * webhooks, /oauth/token) are never machine-authenticated.
 */
@Injectable()
export class MachineAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly machineAuth: MachineAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    // M4 fold: scope this VideoMeet global guard to conferencing routes only.
    if (!isConferencingRoute(request)) return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return true; // no bearer → let AuthGuard issue the 401
    }
    const bearer = header.slice(7);
    const correlationHeader = request.headers[CORRELATION_ID_HEADER];
    const correlationId = typeof correlationHeader === 'string' ? correlationHeader : '';

    if (MachineAuthService.looksLikeApiKey(bearer)) {
      // A vmk_ key is unambiguously a machine credential — resolve or 401.
      request.actor = await this.machineAuth.resolveFromApiKey(bearer, correlationId);
      return true;
    }

    // Otherwise try it as a public-API OAuth JWT. If it is not one (null), leave
    // it for the AuthGuard to verify as a human session token.
    const actor = await this.machineAuth.resolveFromOAuthJwt(bearer, correlationId);
    if (actor !== null) {
      request.actor = actor;
    }
    return true;
  }
}
