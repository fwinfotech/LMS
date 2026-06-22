import type { Clock } from '@repo/novaflow-shared-kernel';
import { systemClock } from '@repo/novaflow-shared-kernel';

/** Resolves the `me()` / `now()` context functions at plan time (PRD §6.1). */
export interface QueryContext {
  /** Principal id resolved for `me()`; null when unauthenticated. */
  me: string | null;
  /** ISO timestamp resolved for `now()`. */
  now: string;
}

export function makeContext(me: string | null, clock: Clock = systemClock): QueryContext {
  return { me, now: clock.now().toISOString() };
}
