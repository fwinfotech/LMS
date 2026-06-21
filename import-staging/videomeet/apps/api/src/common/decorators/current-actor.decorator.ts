import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ActorRequest, RequestActor } from '../request-actor.js';

/**
 * T017 — `@CurrentActor()` exposes the accountId/sessionId/account/membership
 * principal resolved by the guard chain. Only valid on authenticated routes
 * (the AuthGuard guarantees presence there).
 */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestActor => {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    const actor = request.actor;
    if (actor === undefined) {
      throw new Error(
        '@CurrentActor() used on a route the AuthGuard did not authenticate',
      );
    }
    return actor;
  },
);
