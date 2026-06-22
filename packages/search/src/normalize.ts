/**
 * Term normalization (FR-010, FR-011, FR-013, FR-014). This is the single place where a raw,
 * user-supplied search term is sanitized into a canonical lookup key. It is shared by every adapter
 * so case/accent folding and the literal-text guarantee hold regardless of the runtime, and so the
 * Postgres adapter can hand the term to `plainto_tsquery`/`websearch_to_tsquery` knowing it can
 * never be interpreted as a query operator (no injection, FR-010).
 */
import { SearchTermTooLongError } from './port';

/** Upper bound on a search term. Beyond this the service returns a typed error, never a 500. */
export const MAX_TERM_LENGTH = 256;

/**
 * The outcome of normalizing a term. `kind: 'empty'` is the empty/whitespace short-circuit signal —
 * the service returns an empty success result without scanning unbounded data (FR-013). `kind: 'ok'`
 * carries the canonical key (folded, whitespace-collapsed) plus the cleaned literal words used to
 * build a parameterized, operator-free query. Oversized terms never reach here: {@link normalizeTerm}
 * throws the typed {@link SearchTermTooLongError} instead (FR-014).
 */
export type NormalizedTerm =
  | { readonly kind: 'empty' }
  | {
      /** A non-empty, normalized term. */
      readonly kind: 'ok';
      /** Case- and accent-folded, whitespace-collapsed canonical key (for in-memory matching). */
      readonly key: string;
      /** Literal words from the term, used to build an operator-free FTS query (FR-010). */
      readonly words: readonly string[];
    };

/**
 * Fold case and accents so "Roadmap", "roadmap", "ROADMAP", and "rôadmap" normalize to the same key
 * (FR-011). Unicode NFD decomposition + combining-mark stripping is the defined, consistent
 * accent-folding behavior; case-folding is `toLowerCase`. This is intentionally identical to what the
 * Postgres `unaccent`/`lower` pipeline would do for the ASCII/Latin titles in scope.
 */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Normalize a raw term:
 * - trim + collapse internal whitespace runs to a single space;
 * - empty / whitespace-only → the `empty` short-circuit signal (FR-013);
 * - length is checked on the TRIMMED term against {@link MAX_TERM_LENGTH}; over → typed error (FR-014);
 * - case + accent folding via {@link fold} (FR-011);
 * - special FTS/operator characters (`& | : ' " ( ) ! < > *`) are treated as literal user text:
 *   they are dropped from the word list used to build a query, but NEVER passed through as operators,
 *   so a term like `a & b` searches for the literal words `a` and `b` and can neither error nor
 *   inject (FR-010). The folded `key` retains them for exact in-memory substring matching.
 *
 * Throws {@link SearchTermTooLongError} (a typed validation error) for oversized input — never a 500.
 */
export function normalizeTerm(raw: string): NormalizedTerm {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return { kind: 'empty' };
  if (collapsed.length > MAX_TERM_LENGTH) {
    throw new SearchTermTooLongError(MAX_TERM_LENGTH, collapsed.length);
  }

  const key = fold(collapsed);
  // Split on whitespace, then strip FTS-special / operator characters so each remaining token is a
  // plain literal word. Tokens that were ENTIRELY special characters drop out (they carry no text).
  const words = key
    .split(' ')
    .map((w) => w.replace(/[&|:'"()!<>*]/g, ''))
    .filter((w) => w.length > 0);

  // If the term was nothing but special characters there are no literal words to match; treat it as
  // an empty (no-result-but-success) search rather than an error (FR-010, FR-013).
  if (words.length === 0) return { kind: 'empty' };

  return { kind: 'ok', key, words };
}
