import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConsentRequiredError, DomainError } from '@repo/shared-kernel';
import type { Request } from 'express';

import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../application/consent.service';
import { REQUIRES_CONSENT } from './requires-consent.decorator';

type WithPrincipal = Request & { principal?: Principal };

/**
 * The minor-aware overlay 036 fills at startup ({@link MinorGuardianModule}). The default is absent — an
 * adult-only world where the gate's existing `isGranted` path decides — so 009 stays free of any
 * dependency on 036 (registry pattern). Realized by `GuardianConsentResolver`.
 */
export interface MinorGuardianGateResolver {
  resolve(
    tenantId: string,
    subjectId: string,
    purpose: string,
  ): Promise<'not_a_minor' | 'allowed' | 'banned' | 'guardian_consent_missing'>;
}

/**
 * A banned-category purpose attempted for a minor — refused unconditionally (036, FR-006).
 * Extends {@link DomainError} directly so it can carry its own `MINOR_BANNED_CATEGORY` code literal
 * (the shared `ForbiddenError` fixes `code`); maps to 403 via the `forbidden` kind.
 */
class MinorBannedCategoryGateError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'MINOR_BANNED_CATEGORY' as const;
  constructor(purpose: string) {
    super(`Purpose "${purpose}" is banned for minors`, [
      { field: 'purpose', message: 'minor_banned_category' },
    ]);
  }
}

/**
 * Denies a `@RequiresConsent(purpose)` route with 403 when the principal lacks that consent (FR-005).
 * For a MINOR subject (036), consults the registered {@link MinorGuardianGateResolver}: a banned-category
 * purpose is refused outright; a non-banned purpose needs valid guardian consent; adults are unaffected.
 */
@Injectable()
export class ConsentGateGuard implements CanActivate {
  private resolver: MinorGuardianGateResolver | null = null;

  constructor(
    private readonly reflector: Reflector,
    private readonly consent: ConsentService,
  ) {}

  /** 036 registers its resolver here at module init (no 009→036 dependency edge). */
  registerMinorResolver(resolver: MinorGuardianGateResolver): void {
    this.resolver = resolver;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const purpose = this.reflector.getAllAndOverride<string | undefined>(REQUIRES_CONSENT, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (purpose === undefined) return true;
    const principal = ctx.switchToHttp().getRequest<WithPrincipal>().principal;
    if (!principal) throw new ConsentRequiredError(`Consent required for "${purpose}"`);

    // Minor-aware overlay (036). For an adult subject this returns 'not_a_minor' and the normal
    // isGranted path below decides — adults are completely unaffected.
    if (this.resolver) {
      const decision = await this.resolver.resolve(
        principal.tenantId,
        principal.accountId,
        purpose,
      );
      if (decision === 'banned') throw new MinorBannedCategoryGateError(purpose);
      if (decision === 'guardian_consent_missing') {
        throw new ConsentRequiredError(`Guardian consent required for "${purpose}"`, [
          { field: 'consent', message: purpose },
        ]);
      }
      if (decision === 'allowed') return true; // valid guardian consent
      // 'not_a_minor' → fall through to the adult path
    }

    const granted = await this.consent.isGranted(principal.tenantId, principal.accountId, purpose);
    if (!granted) {
      throw new ConsentRequiredError(`Consent required for "${purpose}"`, [
        { field: 'consent', message: purpose },
      ]);
    }
    return true;
  }
}
