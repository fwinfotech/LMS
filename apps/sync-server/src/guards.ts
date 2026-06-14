import { isRole, type Principal as PolicyPrincipal } from '@novaflow/permissions';
import { UnauthorizedError } from '@novaflow/shared-kernel';
import type { FastifyRequest } from 'fastify';

import type { Principal } from './context';

/** Require an authenticated principal; throws 401 otherwise (Art. III). */
export function requirePrincipal(req: FastifyRequest): Principal {
  if (!req.principal) throw new UnauthorizedError('Authentication required');
  return req.principal;
}

/** Map the request principal onto the permissions Principal (unknown roles → member). */
export function policyPrincipal(p: Principal): PolicyPrincipal {
  return { accountId: p.accountId, workspaceId: p.workspaceId, role: isRole(p.role) ? p.role : 'member' };
}
