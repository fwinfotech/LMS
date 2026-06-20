import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { UnauthorizedError } from '@repo/shared-kernel';
import type { Request } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { OperatorRecoveryService } from '../application/operator-recovery.service';

type WithPrincipal = Request & { principal?: Principal };

/**
 * Gates every recovery route to the platform-operator authority (053, FR-014). Runs AFTER `JwtAuthGuard`
 * (so `req.principal` is present) and delegates to `OperatorRecoveryService.assertOperator`, which is
 * fail-closed: super_admin OR a non-revoked grant; an org_admin without the grant is refused with 403 and
 * shown no recovery data. The decision lives in the application layer (Art. V); this guard only invokes it.
 */
@Injectable()
export class RecoveryOperatorGuard implements CanActivate {
  constructor(private readonly recovery: OperatorRecoveryService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const principal = ctx.switchToHttp().getRequest<WithPrincipal>().principal;
    if (!principal) throw new UnauthorizedError('Authentication required');
    await this.recovery.assertOperator(principal); // throws RecoveryForbiddenError (403) on refusal
    return true;
  }
}
