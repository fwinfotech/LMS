import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { SessionStore } from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { UnauthorizedError } from '@repo/novaflow-shared-kernel';
import type { MembershipRepository } from '@repo/permissions';
import type { Request } from 'express';

import { NOVAFLOW_POOL, WORKSPACE_MEMBERSHIPS, WORKSPACE_SESSIONS } from '../workspace.tokens';
import type { Principal } from './principal';
import { devHeadersEnabled, resolvePrincipal } from './resolve-principal';

export type WithWorkspacePrincipal = Request & { principal?: Principal };

/**
 * NestJS wrapper around NovaFlow's `resolvePrincipal` seam (Task 6 / M9). The credential logic is
 * UNCHANGED (API-key / session / dev-header → workspace_members role); only the Fastify `onRequest`
 * hook becomes a guard. A request with no resolvable principal is a 401 (mapped by
 * WorkspaceExceptionFilter), exactly as the Fastify `requirePrincipal` did.
 */
@Injectable()
export class WorkspacePrincipalGuard implements CanActivate {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(WORKSPACE_SESSIONS) private readonly sessions: SessionStore,
    @Inject(WORKSPACE_MEMBERSHIPS) private readonly memberships: MembershipRepository,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithWorkspacePrincipal>();
    const principal = await resolvePrincipal(req, {
      pool: this.pool,
      sessions: this.sessions,
      memberships: this.memberships,
      devHeaders: devHeadersEnabled(),
    });
    if (!principal) throw new UnauthorizedError('Authentication required');
    req.principal = principal;
    return true;
  }
}

/**
 * SOFT principal guard for routes that serve ANONYMOUS callers (register/login/refresh). Mirrors the
 * Fastify global `onRequest` resolve hook: it resolves the principal if present and sets it on the
 * request, but NEVER throws on absence. Handlers that need identity (logout/me) call
 * {@link requirePrincipal} in-handler to enforce a 401 — exactly as the Fastify `requirePrincipal(req)` did.
 */
@Injectable()
export class WorkspaceOptionalPrincipalGuard implements CanActivate {
  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(WORKSPACE_SESSIONS) private readonly sessions: SessionStore,
    @Inject(WORKSPACE_MEMBERSHIPS) private readonly memberships: MembershipRepository,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithWorkspacePrincipal>();
    req.principal =
      (await resolvePrincipal(req, {
        pool: this.pool,
        sessions: this.sessions,
        memberships: this.memberships,
        devHeaders: devHeadersEnabled(),
      })) ?? undefined;
    return true;
  }
}

/** Enforce a resolved principal in-handler (soft-guarded routes); a 401 on absence (mapped by the filter). */
export function requirePrincipal(p: Principal | undefined): Principal {
  if (!p) throw new UnauthorizedError('Authentication required');
  return p;
}
