/**
 * Offline download config (050). Both values are device-side governors with no server authority: the
 * server cannot observe device free space or how long content has been held offline, so the budget and the
 * revalidation window are enforced here (Complexity Tracking). Overridable for tests.
 */

/** Per-learner total on-device download budget — default 2 GB (FR-006/Q4). */
export const STORAGE_BUDGET_BYTES = 2_000_000_000;

/** Playable-offline window before a download must be revalidated under a fresh link — default 30 days (FR-014/Q3). */
export const OFFLINE_WINDOW_DAYS = 30;

/** 30 days in epoch milliseconds — the staleness threshold derived from OFFLINE_WINDOW_DAYS. */
export const OFFLINE_WINDOW_MS = OFFLINE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** Storage keys for the on-device caches (Art. VIII — both are derived, reconcilable). */
export const DOWNLOADS_KEY = 'lumen.offline.downloads';
export const COMPLETIONS_KEY = 'lumen.offline.completions';
