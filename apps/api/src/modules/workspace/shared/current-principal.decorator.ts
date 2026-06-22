import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { UnauthorizedError } from '@repo/novaflow-shared-kernel';

import type { Principal } from './principal';
import type { WithWorkspacePrincipal } from './workspace-principal.guard';

/** Controller param: the workspace Principal attached by WorkspacePrincipalGuard. */
export const CurrentPrincipal = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  const req = ctx.switchToHttp().getRequest<WithWorkspacePrincipal>();
  if (!req.principal) throw new UnauthorizedError('Authentication required');
  return req.principal;
});
