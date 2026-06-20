/**
 * 043 — SessionState value object. The lifecycle of a live class session.
 *
 * Legal transitions: scheduled→live, live→ended, scheduled→cancelled, live→cancelled (an in-flight
 * class can be aborted). `ended` and `cancelled` are terminal. Reschedule is allowed only from
 * `scheduled` (a session that has gone live/ended/cancelled cannot be moved).
 */
export const SESSION_STATES = ['scheduled', 'live', 'ended', 'cancelled'] as const;
export type SessionState = (typeof SESSION_STATES)[number];

const TRANSITIONS: Readonly<Record<SessionState, readonly SessionState[]>> = {
  scheduled: ['live', 'cancelled'],
  live: ['ended', 'cancelled'],
  ended: [],
  cancelled: [],
};

export const isSessionState = (value: string): value is SessionState =>
  (SESSION_STATES as readonly string[]).includes(value);

export const canTransition = (from: SessionState, to: SessionState): boolean =>
  TRANSITIONS[from].includes(to);

/** A session may be rescheduled only while still `scheduled` — never after it has run or been cancelled. */
export const canReschedule = (state: SessionState): boolean => state === 'scheduled';

/** Cancelling is a no-op when already cancelled (idempotent), permitted from scheduled or live. */
export const canCancel = (state: SessionState): boolean =>
  state === 'scheduled' || state === 'live';
