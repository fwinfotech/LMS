/**
 * Fractional-index rank helper for drag-and-drop reorder. A drop computes a new `rank` strictly
 * BETWEEN its two neighbors without renumbering siblings (so a reorder is a single-attribute write).
 *
 * Ranks are lexicographically-sortable strings over a base-62 alphabet. `reorderRank(prev, next)`
 * returns a value that sorts strictly after `prev` and strictly before `next`:
 *   - prev=null, next=null  → first item ever ("U", the midpoint digit)
 *   - prev=null            → before `next` (head insert)
 *   - next=null            → after `prev` (tail insert)
 *   - both                 → midpoint between them (dense inserts append a digit, never collide)
 *
 * RANK-MONOTONIC invariant: the result is ALWAYS strictly between its neighbors and never equal to
 * either, for boundary (head/tail/empty) and dense cases.
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length; // 62
const MIN = DIGITS[0]!; // '0'
const MID = DIGITS[Math.floor(BASE / 2)]!; // 'U'

function digitValue(ch: string): number {
  const v = DIGITS.indexOf(ch);
  return v === -1 ? 0 : v;
}

/** Midpoint string strictly between `a` and `b`, where a < b lexicographically (or b === null = +∞). */
function between(a: string, b: string | null): string {
  let i = 0;
  let result = '';
  // Walk shared prefix.
  for (;;) {
    const da = i < a.length ? digitValue(a[i]!) : 0;
    const db = b !== null && i < b.length ? digitValue(b[i]!) : BASE;
    if (da === db) {
      result += DIGITS[da]!;
      i++;
      continue;
    }
    const mid = Math.floor((da + db) / 2);
    if (mid !== da) {
      return result + DIGITS[mid]!;
    }
    // Neighbors are adjacent digits (db === da + 1): descend into `a`'s tail, treating `b` as +∞.
    result += DIGITS[da]!;
    a = a.slice(i + 1);
    b = null;
    i = 0;
  }
}

/**
 * Compute a rank strictly between `prev` and `next`. Either may be null (head/tail/empty).
 * Throws only if `prev >= next` (caller passed neighbors out of order).
 */
export function reorderRank(prev: string | null | undefined, next: string | null | undefined): string {
  const a = prev ?? null;
  const b = next ?? null;

  if (a === null && b === null) return MID;
  if (a === null) {
    // Head insert: midpoint between the floor (MIN-prefixed) and `next`.
    return between(MIN, b);
  }
  if (b === null) {
    // Tail insert: a value strictly greater than `a` — append the midpoint digit.
    return a + MID;
  }
  if (a >= b) {
    throw new Error(`reorderRank: prev (${a}) must sort before next (${b})`);
  }
  return between(a, b);
}

/** Convenience: the rank for inserting at the head of a list whose first item has `firstRank`. */
export function rankBefore(firstRank: string | null | undefined): string {
  return reorderRank(null, firstRank ?? null);
}

/** Convenience: the rank for appending after a list whose last item has `lastRank`. */
export function rankAfter(lastRank: string | null | undefined): string {
  return reorderRank(lastRank ?? null, null);
}
