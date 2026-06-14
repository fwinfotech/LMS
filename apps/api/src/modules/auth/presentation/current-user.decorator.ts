import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { UnauthorizedError } from '@repo/shared-kernel';

import type { Principal } from '../application/policy.service';
import type { WithPrincipal } from './jwt-auth.guard';

/** Controller param: the authenticated Principal (requires JwtAuthGuard). */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal => {
    const req = ctx.switchToHttp().getRequest<WithPrincipal>();
    if (!req.principal) throw new UnauthorizedError('Authentication required');
    return req.principal;
  },
);
