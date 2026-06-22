/**
 * 051 digest combination (FR-017, edge case "Digest with zero items"). A pure function that folds a
 * recipient's `batch` items into a SINGLE digest payload so the worker sends one digest delivery (one
 * email, one inbox roll-up) at the digest hour rather than one per item. With zero items it emits
 * nothing (no empty digest is ever sent).
 */

/** One batched item destined for a recipient's digest. */
export interface DigestItem {
  notificationId: string;
  summary: string;
  sourceId: string;
  actorId: string;
  at: string;
}

/** The combined digest payload for one recipient. */
export interface DigestPayload {
  recipientId: string;
  workspaceId: string;
  count: number;
  items: DigestItem[];
  /** A short human-readable headline ("3 updates", "1 update") for the email/inbox surface. */
  title: string;
}

/**
 * Combine a recipient's batched items into one digest payload.
 *
 * @returns a {@link DigestPayload} when there is at least one item; `null` when there are ZERO items
 *   (no empty digest is sent). Items are ordered oldest-first (chronological) and deduped by
 *   notificationId so a retry that re-collects the same item never double-counts the digest.
 */
export function combineDigest(
  recipientId: string,
  workspaceId: string,
  items: readonly DigestItem[],
): DigestPayload | null {
  if (items.length === 0) return null;

  const seen = new Set<string>();
  const deduped: DigestItem[] = [];
  for (const item of items) {
    if (seen.has(item.notificationId)) continue;
    seen.add(item.notificationId);
    deduped.push(item);
  }
  deduped.sort((a, b) => a.at.localeCompare(b.at));

  const count = deduped.length;
  return {
    recipientId,
    workspaceId,
    count,
    items: deduped,
    title: count === 1 ? '1 update' : `${count} updates`,
  };
}
