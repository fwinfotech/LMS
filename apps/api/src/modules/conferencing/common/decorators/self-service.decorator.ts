import { SetMetadata } from '@nestjs/common';

export const IS_SELF_SERVICE_KEY = 'videomeet:isSelfService';

/**
 * Marks an authenticated route that needs no org permission — the FR-017
 * self-service carve-out (`/me/**`, org creation, invitation acceptance,
 * self-exit). Every role including AUDITOR may use these (FR-014).
 *
 * Without this marker (or `@RequirePermission`), the PermissionsGuard
 * denies the route by default — default-deny is mechanism, not convention
 * (research R8, US2-AS5).
 */
export const SelfService = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_SELF_SERVICE_KEY, true);
