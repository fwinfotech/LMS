/**
 * Behavioural/targeted-processing ban for minors (FR-006, DPDP Sec. 9). The FLOOR set is refused for
 * any minor OUTRIGHT — no consent, guardian or otherwise, can enable it. A tenant may ADD categories
 * (`minorBannedCategoriesExtra`) but can NEVER reduce the floor. Purpose keys that are themselves a
 * banned category, or that map to one, are denied before consent is consulted (D8).
 */
export const BANNED_CATEGORY_FLOOR = [
  'behavioural_tracking',
  'profiling',
  'automated_decisioning',
  'advertising_personalization',
] as const;
export type BannedCategory = (typeof BANNED_CATEGORY_FLOOR)[number];

/**
 * Maps a consent purpose key to its banned category, if any. The launch purposes `analytics` (beyond
 * essential operation) and `marketing` (ad/marketing personalization) fall under the floor; everything
 * else is guardian-gateable rather than banned.
 */
const PURPOSE_TO_CATEGORY: Readonly<Record<string, BannedCategory>> = {
  analytics: 'behavioural_tracking',
  marketing: 'advertising_personalization',
};

/** Parse the `minorBannedCategoriesExtra` comma-list policy into a deduped set (add-only to the floor). */
export const parseExtraCategories = (raw: string | null | undefined): readonly string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/**
 * True when a purpose is banned for a minor — either the purpose key itself is a banned category, or it
 * maps to one — across the floor set plus any tenant extras. The floor is never reduced.
 */
export const isBannedForMinor = (purpose: string, extra: readonly string[] = []): boolean => {
  const banned = new Set<string>([...BANNED_CATEGORY_FLOOR, ...extra]);
  if (banned.has(purpose)) return true;
  const category = PURPOSE_TO_CATEGORY[purpose];
  return category !== undefined && banned.has(category);
};
