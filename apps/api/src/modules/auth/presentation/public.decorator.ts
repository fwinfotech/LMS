import { SetMetadata } from '@nestjs/common';

/**
 * Marks a controller (or route) as intentionally unauthenticated — a deliberate public surface such as
 * the health probes, the locale catalog, or public credential verification.
 *
 * It exists primarily as an *intent* marker consumed by the `lms-auth-default-deny` invariant (096),
 * which fails the gate if any LMS controller is neither `@UseGuards(JwtAuthGuard)` nor `@Public()` —
 * closing the "forgot the guard → silently public" class of bug that left the tenant-admin surface open
 * (review C1). A future global default-deny LMS auth guard will also read this marker to skip public
 * routes; until then it documents intent and powers the invariant.
 */
export const IS_PUBLIC_KEY = 'lms:isPublic';

/** Declare a controller/route intentionally public (no Principal required). */
export const Public = (): ClassDecorator & MethodDecorator => SetMetadata(IS_PUBLIC_KEY, true);
