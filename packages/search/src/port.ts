/**
 * The search domain port (Principle X — hexagonal architecture). This module carries NO
 * infrastructure dependency: no `pg`, no Fastify, no React. Adapters (in-memory, Postgres, and any
 * future Meilisearch/pgvector engine) implement `SearchPort`; routes, the NovaQL planner, and client
 * code depend ONLY on these types, so an adapter swap never touches those layers (FR-004, SC-008).
 */
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/** A workspace-scoped search request. The workspace id is explicit, never inferred (Art. II). */
export interface SearchQuery {
  /** The caller's active workspace. Every adapter MUST scope its query to this id (FR-006). */
  readonly workspaceId: string;
  /** Raw, user-supplied free text. Treated as literal text by every adapter (FR-010). */
  readonly term: string;
  /** Maximum number of hits to return (bounded page size, FR-012). */
  readonly limit: number;
  /** Number of leading hits to skip (pagination; a page past the last returns empty, FR-012). */
  readonly offset: number;
}

/** A single ranked match: a node summary sufficient to open the inspector without a UUID (FR-001). */
export interface SearchHit {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  /** Relevance signal; higher ranks first. Comparable only within a single result set. */
  readonly rank: number;
}

/** A bounded, ranked result page plus pagination metadata (FR-001, FR-012). */
export interface SearchResult {
  readonly hits: readonly SearchHit[];
  /** Total matches across all pages within scope (so the UI can show "N results"). */
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

/**
 * Search-specific machine-readable error codes (Art. IX). `SEARCH_TERM_TOO_LONG` is mapped to the
 * existing `VALIDATION_FAILED` HTTP status (422) via {@link SearchTermTooLongError} so the route
 * never returns a 500 for bad input (FR-014, SC-006).
 */
export const SEARCH_ERROR_CODES = {
  SEARCH_TERM_TOO_LONG: 'SEARCH_TERM_TOO_LONG',
} as const;

export type SearchErrorCode = (typeof SEARCH_ERROR_CODES)[keyof typeof SEARCH_ERROR_CODES];

/**
 * A typed, never-500 validation error for an oversized term. Extends the shared
 * `ValidationFailedError` so the sync-server error filter maps it to 422; the machine-readable
 * `searchCode` is surfaced in `details` for clients that branch on the specific cause.
 */
export class SearchTermTooLongError extends ValidationFailedError {
  readonly searchCode: SearchErrorCode = SEARCH_ERROR_CODES.SEARCH_TERM_TOO_LONG;

  constructor(maxLength: number, actualLength: number) {
    super(`Search term exceeds the maximum length of ${maxLength} characters`, {
      searchCode: SEARCH_ERROR_CODES.SEARCH_TERM_TOO_LONG,
      maxLength,
      actualLength,
    });
  }
}

/**
 * The single search abstraction. An adapter receives an ALREADY workspace-scoped query; the
 * application service ({@link SearchService}) is responsible for normalization and for filtering the
 * returned hits to the caller's read-set, so every adapter observes the identical contract.
 */
export interface SearchPort {
  search(query: SearchQuery): Promise<SearchResult>;
}
