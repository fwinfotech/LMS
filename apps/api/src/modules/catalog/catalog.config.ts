/**
 * 047 search-engine config. Operator-tunable knobs for the Postgres-FTS search engine that backs 014's
 * SearchPort: the bounded rating boost cap (Clarification 2), the dedicated-analyzer locale set
 * (Clarification 1), the fixed INR price-band boundaries (Clarification 3), and the typeahead minimum.
 * All defaults are read from env once at module load; nothing here is per-request.
 */

/** A fixed INR price band: a label and its inclusive lower bound in paise (minor units). */
export interface PriceBandSpec {
  readonly label: string;
  /** Inclusive lower bound in paise; a band matches priceMinor >= minMinor and < the next band's minMinor. */
  readonly minMinor: number;
}

export interface SearchEngineConfig {
  /** Logical index name (kept for parity/observability; the Postgres adapter ignores it). */
  readonly indexName: string;
  /** Max fraction of the textual relevance score the rating may add as a boost (default 0.12). */
  readonly ratingBoostCap: number;
  /** Locales with dedicated language-aware analysis; all others fall back to the neutral analyzer. */
  readonly dedicatedAnalyzers: readonly string[];
  /** Fixed INR price bands, ascending by lower bound. */
  readonly priceBands: readonly PriceBandSpec[];
  /** Minimum characters before typeahead suggestions are produced (default 2). */
  readonly suggestMinChars: number;
}

const num = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Default INR price bands (paise): Free (0) / Under ₹500 / ₹500–₹1,999 / ₹2,000–₹4,999 / ₹5,000+.
 * Boundaries are operator-configurable via SEARCH_PRICE_BANDS (comma-separated rupee boundaries, e.g.
 * "500,2000,5000"). Bands are stable across queries (computed at index time, never from a result set).
 */
export const DEFAULT_PRICE_BANDS: readonly PriceBandSpec[] = [
  { label: 'Free', minMinor: 0 },
  { label: 'Under ₹500', minMinor: 1 },
  { label: '₹500–₹1,999', minMinor: 50_000 },
  { label: '₹2,000–₹4,999', minMinor: 200_000 },
  { label: '₹5,000+', minMinor: 500_000 },
];

/**
 * Build price bands from comma-separated RUPEE boundaries (e.g. "500,2000,5000"). The first band is always
 * Free (0); the second is "Under ₹<b1>" starting at 1 paise; each subsequent boundary opens a new band.
 * Returns the defaults when no/empty/invalid input is given.
 */
export const parsePriceBands = (raw: string | undefined): readonly PriceBandSpec[] => {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PRICE_BANDS;
  const rupees = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (rupees.length === 0) return DEFAULT_PRICE_BANDS;
  const fmt = (r: number): string => `₹${r.toLocaleString('en-IN')}`;
  const bands: PriceBandSpec[] = [{ label: 'Free', minMinor: 0 }];
  for (let i = 0; i < rupees.length; i++) {
    const curr = rupees[i] as number; // guaranteed by the loop bound
    const prev = i === 0 ? 0 : (rupees[i - 1] as number);
    const minMinor = i === 0 ? 1 : prev * 100;
    const label = i === 0 ? `Under ${fmt(curr)}` : `${fmt(prev)}–${fmt(curr - 1)}`;
    bands.push({ label, minMinor });
  }
  const last = rupees[rupees.length - 1] as number;
  bands.push({ label: `${fmt(last)}+`, minMinor: last * 100 });
  return bands;
};

const csv = (raw: string | undefined, fallback: readonly string[]): readonly string[] => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parts = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts : fallback;
};

/** Read the search-engine config from the environment (operator-configurable; sensible defaults). */
export const loadSearchEngineConfig = (
  env: NodeJS.ProcessEnv = process.env,
): SearchEngineConfig => ({
  indexName: env.SEARCH_INDEX_NAME ?? `courses_${env.NODE_ENV ?? 'dev'}`,
  ratingBoostCap: num(env.SEARCH_RATING_BOOST_CAP, 0.12),
  dedicatedAnalyzers: csv(env.SEARCH_DEDICATED_ANALYZERS, ['en', 'hi']),
  priceBands: parsePriceBands(env.SEARCH_PRICE_BANDS),
  suggestMinChars: Math.max(1, Math.trunc(num(env.SEARCH_SUGGEST_MIN_CHARS, 2))),
});

/** DI token for the loaded search-engine config. */
export const SEARCH_ENGINE_CONFIG = Symbol('SEARCH_ENGINE_CONFIG');
