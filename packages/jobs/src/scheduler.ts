/** Missed-tick detection (Art. VII). Pure: a tick is missed if now is past the expected time + tolerance. */
export const isTickMissed = (expectedAt: Date, now: Date, toleranceMs = 60_000): boolean =>
  now.getTime() - expectedAt.getTime() > toleranceMs;

/** Next expected tick at or after `now` for a fixed-interval schedule anchored at `anchor`. */
export const nextTick = (anchor: Date, intervalMs: number, now: Date): Date => {
  const elapsed = now.getTime() - anchor.getTime();
  const periods = Math.max(0, Math.ceil(elapsed / intervalMs));
  return new Date(anchor.getTime() + periods * intervalMs);
};
