/**
 * 043 — DI tokens for the live-sessions module. The conferencing provider sits behind a single
 * replaceable port (FR-003); the repository hides all SQL behind the application layer (Art. XII).
 */
export const LIVE_SESSION_REPOSITORY = Symbol('LIVE_SESSION_REPOSITORY');
export const CONFERENCING_PROVIDER = Symbol('CONFERENCING_PROVIDER');
export const LIVE_RECORDING_CONSENT = Symbol('LIVE_RECORDING_CONSENT');
export const LIVE_REMINDER_WRITER = Symbol('LIVE_REMINDER_WRITER');
