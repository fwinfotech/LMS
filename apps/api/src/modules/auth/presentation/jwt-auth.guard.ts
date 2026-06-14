import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { UnauthorizedError } from '@repo/shared-kernel';
import type { Request } from 'express';

import { getRequestContext } from '../../../common/correlation/correlation';
import type { Principal } from '../application/policy.service';
import { TOKEN_SERVICE } from '../auth.tokens';
import type { TokenService } from '../domain/ports';
import { isRole } from '../domain/role';

export type WithPrincipal = Request & { principal?: Principal };

/** Verifies the Bearer access token and attaches the Principal (Art. V — authz in the app layer). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(TOKEN_SERVICE) private readonly tokens: TokenService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<WithPrincipal>();
    const header = req.headers.authorization;
    if (header === undefined || !header.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing bearer token');
    }
    let claims;
    try {
      claims = this.tokens.verifyAccess(header.slice(7));
    } catch {
      throw new UnauthorizedError('Invalid or expired token');
    }
    if (!isRole(claims.role)) throw new UnauthorizedError('Invalid token');
    req.principal = { accountId: claims.sub, tenantId: claims.tenantId, role: claims.role };
    const c = getRequestContext(req);
    c.principalId = claims.sub;
    c.tenantId = claims.tenantId;
    return true;
  }
}
