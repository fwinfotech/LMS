import { SetMetadata } from '@nestjs/common';

export const REQUIRES_CONSENT = 'lumen:requires-consent';

/**
 * Mark a route as consent-gated for a purpose (FR-005). Apply with the auth guard, e.g.
 * `@UseGuards(JwtAuthGuard, ConsentGateGuard) @RequiresConsent('marketing')`. Other features (021, …)
 * reuse this to gate their protected flows.
 */
export const RequiresConsent = (purpose: string): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRES_CONSENT, purpose);
