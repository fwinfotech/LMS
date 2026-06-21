import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'videomeet:isPublic';

/**
 * Marks a route as reachable without authentication. Only the enumerated
 * public surface uses this (sign-up, sign-in, verify, reset, invitation
 * preview, guest identify/resume, health, docs) — everything else is
 * default-deny (research R8).
 */
export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);
