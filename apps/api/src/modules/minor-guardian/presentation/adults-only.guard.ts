import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UnauthorizedError } from '@repo/shared-kernel';
import type { Request } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { MinorStatusService } from '../application/minor-status.service';
import { ADULTS_ONLY } from './adults-only.decorator';

type WithPrincipal = Request & { principal?: Principal };

/** Refuses an `@AdultsOnly()` route for a minor with 403 `minor_access_denied` (FR-008). */
@Injectable()
export class AdultsOnlyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly minorStatus: MinorStatusService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const adultsOnly = this.reflector.getAllAndOverride<boolean | undefined>(ADULTS_ONLY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!adultsOnly) return true;
    const principal = ctx.switchToHttp().getRequest<WithPrincipal>().principal;
    if (!principal) throw new UnauthorizedError('Authentication required');
    await this.minorStatus.assertNotMinor(principal); // throws MinorAccessDeniedError for a minor
    return true;
  }
}
