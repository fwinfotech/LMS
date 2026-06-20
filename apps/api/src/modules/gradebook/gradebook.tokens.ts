/**
 * Gradebook DI tokens (046). The read port binds to a Prisma read-replica adapter; the export audit
 * reuses the shared `AUDIT_RECORD` + `CLOCK` from `common/tokens` (no new token for those).
 *
 * No new Prisma model or migration: this slice is a read-side composition over existing tables —
 * `course`, `enrollment`, `accounts`, `user_profile`, `lesson`, `lesson_completion`, `assessment`,
 * `question`, `submission`. The only write is the append-only `gradebook.exported` `AuditRecord`, and
 * the `audit_log` table (with its append-only trigger) already exists from the audit slice and is
 * already in the test-harness TRUNCATE list — so the harness needs no change.
 *
 * Config: `GRADEBOOK_STALLED_DAYS` (env, default 14, clamped [1,365]) — the inactivity window for the
 * cohort "stalled" signal (D8).
 */
export const GRADEBOOK_READ_PORT = Symbol('GRADEBOOK_READ_PORT');

/** Default inactivity window (days) before an active, not-yet-completed learner counts as "stalled". */
export const DEFAULT_STALLED_DAYS = 14;

/** Clamp the configured stalled window to a sane range so the bound interval is always valid. */
export const clampStalledDays = (raw: number): number =>
  Math.min(Math.max(Math.trunc(raw), 1), 365);
