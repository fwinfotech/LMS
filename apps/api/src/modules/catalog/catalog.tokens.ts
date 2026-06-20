/** DI tokens for the catalog/search module (014 + 047). */
export const SEARCH_PORT = Symbol('SEARCH_PORT');
/** 047 — applies SearchableCourse documents to the index (worker-only, off the request path). */
export const INDEXER_PORT = Symbol('INDEXER_PORT');
/** 047 — reads 048's per-course rating aggregate as a ranking signal. */
export const RATING_SIGNAL_PORT = Symbol('RATING_SIGNAL_PORT');
/** 047 — the durable, idempotent index-update ledger (claim/markProcessed/markRetry/markDead/upsert). */
export const INDEX_UPDATE_REPOSITORY = Symbol('INDEX_UPDATE_REPOSITORY');
/** 047 — reads course rows when (re)building a search document. */
export const COURSE_SOURCE_PORT = Symbol('COURSE_SOURCE_PORT');
