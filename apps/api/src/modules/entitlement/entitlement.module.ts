import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ENTITLEMENT } from '../auth/auth.tokens';
import { EntitlementGuard } from './application/entitlement.guard';
import {
  COURSE_ACCESS_REQUIREMENT,
  FALLBACK_GRANT_COUNTER,
  FALLBACK_GRANT_SIGNAL,
  PROVIDER_PROBE,
} from './entitlement.tokens';
import {
  InProcessFallbackGrantCounter,
  PinoFallbackGrantSignal,
} from './infrastructure/pino-fallback-grant-signal';
import { PrismaCourseAccessRequirement } from './infrastructure/prisma-course-access-requirement';
import { RegistryProviderProbe } from './infrastructure/registry-provider-probe';

/**
 * Entitlement guard (035, Art. V/IV/X/XII). The single, switchable entitlement decision point. It
 * **rebinds** the 008 `ENTITLEMENT` token from `DefaultEntitlementAdapter` to `EntitlementGuard`, so
 * every consumer that injects `ENTITLEMENT` (enrollments 015, content-access) flows through one
 * fail-closed decision — with no call-site change (FR-001/FR-006).
 *
 * Composition with 029: the guard's `RegistryProviderProbe` reads the same 008 `EntitlementRegistry`
 * that billing registers its resolver in at `onModuleInit`. When that resolver is present the guard
 * defers entirely to it (029's paywall, untouched); only when NO resolver is present does the
 * environment-driven fallback apply (allow in non-prod, deny in prod, operator-overridable).
 */
@Module({
  imports: [AuthModule], // 008 EntitlementRegistry (for the provider probe)
  providers: [
    EntitlementGuard,
    { provide: COURSE_ACCESS_REQUIREMENT, useClass: PrismaCourseAccessRequirement },
    { provide: PROVIDER_PROBE, useClass: RegistryProviderProbe },
    { provide: FALLBACK_GRANT_COUNTER, useClass: InProcessFallbackGrantCounter },
    { provide: FALLBACK_GRANT_SIGNAL, useClass: PinoFallbackGrantSignal },
    // Rebind the global entitlement port to the guard (replaces auth's DefaultEntitlementAdapter).
    { provide: ENTITLEMENT, useExisting: EntitlementGuard },
  ],
  exports: [ENTITLEMENT, EntitlementGuard],
})
export class EntitlementModule {}
