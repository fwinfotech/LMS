import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConsentRequiredError } from '@repo/shared-kernel';
import type { Request } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../application/consent.service';
import { REQUIRES_CONSENT } from './requires-consent.decorator';

type WithPrincipal = Request & { principal?: Principal };

/** Denies a `@RequiresConsent(purpose)` route with 403 when the principal lacks that consent (FR-005). */
@Injectable()
export class ConsentGateGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly consent: ConsentService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const purpose = this.reflector.getAllAndOverride<string | undefined>(REQUIRES_CONSENT, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (purpose === undefined) return true;
    const principal = ctx.switchToHttp().getRequest<WithPrincipal>().principal;
    if (!principal) throw new ConsentRequiredError(`Consent required for "${purpose}"`);
    const granted = await this.consent.isGranted(principal.tenantId, principal.accountId, purpose);
    if (!granted) {
      throw new ConsentRequiredError(`Consent required for "${purpose}"`, [
        { field: 'consent', message: purpose },
      ]);
    }
    return true;
  }
}
