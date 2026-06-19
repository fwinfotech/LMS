/**
 * Grace window for a subscription entitlement past its period end (039, FR-014). Non-negative hours;
 * default 0 = immediate close at period end (fail-closed). Operators opt into a dunning-style grace
 * window via `ENTITLEMENT_GRACE_WINDOW_HOURS`.
 */

/** Clamp the configured grace hours to a non-negative integer; undefined/negative → 0 (fail-closed). */
export const resolveGraceWindow = (envHours?: number): number =>
  Math.max(0, Math.floor(envHours ?? 0));

/** Milliseconds a subscription entitlement stays live past `currentPeriodEnd`. */
export const graceWindowMs = (graceHours: number): number =>
  resolveGraceWindow(graceHours) * 60 * 60 * 1000;
