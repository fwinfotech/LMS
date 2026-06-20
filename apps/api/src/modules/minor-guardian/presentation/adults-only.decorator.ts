import { SetMetadata } from '@nestjs/common';

export const ADULTS_ONLY = 'lumen:adults-only';

/**
 * Mark a route as adults-only (FR-008). Apply with `JwtAuthGuard` + `AdultsOnlyGuard`; a caller whose
 * derived minor status is true is refused 403 `minor_access_denied`. Any feature can reuse this.
 */
export const AdultsOnly = (): MethodDecorator & ClassDecorator => SetMetadata(ADULTS_ONLY, true);
