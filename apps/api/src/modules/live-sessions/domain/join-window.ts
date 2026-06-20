/**
 * 043 — JoinWindow value object. The open-to-join window around a session's scheduled time, derived
 * purely from `startAt` + duration + the org's pre-open/post-end config (defaults 15 / 30 min).
 *
 *   opensAt  = startAt − preOpenMinutes
 *   closesAt = startAt + expectedDurationMinutes + postEndMinutes
 *
 * Computed on read (no stored flag, no flip job) so it is always consistent after a reschedule.
 */
export interface JoinWindowConfig {
  readonly preOpenMinutes: number;
  readonly postEndMinutes: number;
}

export interface JoinWindow {
  readonly opensAt: Date;
  readonly closesAt: Date;
}

const MINUTE_MS = 60_000;

export const computeJoinWindow = (
  startAt: Date,
  expectedDurationMinutes: number,
  config: JoinWindowConfig,
): JoinWindow => ({
  opensAt: new Date(startAt.getTime() - config.preOpenMinutes * MINUTE_MS),
  closesAt: new Date(
    startAt.getTime() + (expectedDurationMinutes + config.postEndMinutes) * MINUTE_MS,
  ),
});
