import { UnauthorizedError } from '@novaflow/shared-kernel';
import type { FastifyRequest } from 'fastify';

import type { Principal } from './context';

/** Require an authenticated principal; throws 401 otherwise (Art. III). */
export function requirePrincipal(req: FastifyRequest): Principal {
  if (!req.principal) throw new UnauthorizedError('Authentication required');
  return req.principal;
}
