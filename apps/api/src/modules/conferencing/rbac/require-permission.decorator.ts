import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@repo/conferencing-domain';

export const REQUIRE_PERMISSION_KEY = 'videomeet:requirePermission';

/**
 * T026 — declares the FR-017 permission a route requires, e.g.
 * `@RequirePermission('invitation:create')`. Routes without this metadata
 * (and without `@Public`/`@SelfService`) are denied by default (research R8).
 */
export const RequirePermission = (permission: Permission): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_PERMISSION_KEY, permission);
