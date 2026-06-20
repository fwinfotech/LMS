// Public barrel for @novaflow/search. Consumers import the port, transport types, error codes,
// the application service, and the concrete adapters only from here — never a deep path. The
// port-isolation invariant (port-isolation.invariant.test.ts) enforces that routes, the NovaQL
// planner, and web code reference only the abstraction, never an adapter module directly.
export { InMemorySearchAdapter, type SeededNode } from './in-memory-adapter';
export {
  MAX_TERM_LENGTH,
  type NormalizedTerm,
  normalizeTerm,
} from './normalize';
export { PgSearchAdapter } from './pg-adapter';
export {
  SEARCH_ERROR_CODES,
  type SearchErrorCode,
  type SearchHit,
  type SearchPort,
  type SearchQuery,
  type SearchResult,
  SearchTermTooLongError,
} from './port';
export { type ReadPredicate, SearchService } from './search-service';
