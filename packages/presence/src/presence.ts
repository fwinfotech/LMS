/**
 * Ephemeral "who is viewing this node right now" presence (052, US2). Modeled as an expiry-bounded
 * `viewing` relationship from a person to a node, carrying a SERVER-assigned last-seen timestamp.
 * Presence is deliberately NOT a durable graph edge — it lives in its own store and is excluded from
 * every dependency / impact / time-travel traversal (INV-PRESENCE-NOT-IN-GRAPH).
 */
export interface ViewingPresence {
  workspaceId: string;
  nodeId: string;
  accountId: string;
  /** Server-assigned ISO timestamp of the most recent heartbeat. */
  lastSeen: string;
}

/** Default presence intervals (the deliberate realtime-lite scope). Exact values are config. */
export const DEFAULT_HEARTBEAT_MS = 15_000;
export const DEFAULT_EXPIRY_WINDOW_MS = 45_000;

/**
 * Whether a presence record is expired, judged STRICTLY against the passed-in (server) clock — never a
 * client-supplied timestamp (clock-skew safety, spec edge case). A `lastSeen` in the future (a fast
 * client) does NOT keep a viewer artificially present beyond the window measured from the server now;
 * a future lastSeen simply yields a negative age, which is treated as not-expired (still within the
 * window) — the server controls `lastSeen` on write, so this only matters for defense in depth.
 */
export function isExpired(lastSeen: string, now: Date, windowMs: number): boolean {
  const ageMs = now.getTime() - new Date(lastSeen).getTime();
  return ageMs > windowMs;
}

/**
 * Filter a set of presence rows to the currently-active viewers (not expired) as of the server `now`.
 * Pure and deterministic given its inputs — reused by web + mobile so the awareness logic is identical
 * across platforms (Art. X).
 */
export function selectActive<T extends { lastSeen: string }>(
  rows: readonly T[],
  now: Date,
  windowMs: number,
): T[] {
  return rows.filter((r) => !isExpired(r.lastSeen, now, windowMs));
}
