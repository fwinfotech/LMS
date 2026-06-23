import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { type ArgumentsHost, Catch, type ExceptionFilter, Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';
import { ScimError } from '@repo/scim';
import type { Response } from 'express';

import { NOVAFLOW_POOL } from '../workspace.tokens';
import { resolveScimPrincipal } from './resolve-scim';
import type { ScimPrincipal } from './scim-principal';

/**
 * SCIM exception filter (057 FR-043): renders the SCIM error schema (application/scim+json) rather than the
 * workspace `{error,meta}` envelope. A ScimError carries its httpStatus + toBody(); an unknown error becomes
 * a SCIM 500 body (never a leaked stack). This REPLACES WorkspaceExceptionFilter for the SCIM surface.
 */
@Catch()
export class ScimExceptionFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (err instanceof ScimError) {
      res.status(err.httpStatus).type('application/scim+json').json(err.toBody());
      return;
    }
    res
      .status(500)
      .type('application/scim+json')
      .json({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '500', detail: 'Internal error' });
  }
}

export type WithScimPrincipal = { scimPrincipal?: ScimPrincipal; headers: Record<string, string | string[] | undefined> };

/**
 * SCIM auth seam (057 T017): resolves the per-connection bearer token to a ScimPrincipal (NOT a member
 * session). A missing/invalid/revoked token throws ScimError(401), which the ScimExceptionFilter renders.
 * Distinct from WorkspacePrincipalGuard — SCIM tokens are never member sessions.
 */
@Injectable()
export class ScimAuthGuard implements CanActivate {
  constructor(@Inject(NOVAFLOW_POOL) private readonly pool: Pool) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithScimPrincipal>();
    const principal = await resolveScimPrincipal(req, this.pool);
    if (!principal) throw new ScimError(401, 'Invalid or missing SCIM bearer token');
    req.scimPrincipal = principal;
    return true;
  }
}
