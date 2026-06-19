# Research: Catalog Search

**Feature ID:** `014-catalog-search`

Key decisions and the alternatives weighed, kept brief. Grounded in the as-built slice (merged 19c63d9);
items marked *(inferred)* are reasoned from the spec/plan vision, not the source prompt.

## D1 — Read live Postgres state vs. a dedicated search index
**Decision:** the default `SearchPort` adapter (`PostgresSearchAdapter`) queries 011's `Course` table
directly (tenant + published + not-deleted, case-insensitive `contains` over title/description, ordered
by `publishedAt desc`, skip/take + count).
**Why:** ships a correct, tenant-safe P1 learner catalogue search immediately, with no engine to operate.
Reading live state means changes (publish/edit/remove) are reflected instantly, so FR-002/008 hold and
FR-009 (serve while indexing lags) is trivially true — there is no separate index to fall behind.
**Alternatives rejected:** standing up OpenSearch/Elasticsearch/Meilisearch + an outbox-driven indexer
worker up front — disproportionate for the P1 slice and delays the discovery flow that 015 enrollment
depends on. Kept behind the `SearchPort` so the engine can be swapped in later without touching callers.

## D2 — Port-first boundary (`SearchPort`)
**Decision:** define a domain `SearchPort.searchCourses(tenantId, opts)` and inject it via the
`SEARCH_PORT` token; the controller/service never touch SQL or a search SDK.
**Why:** Art. XII clean/hexagonal — the dedicated-engine adapter (and an async indexer) can replace the
Postgres adapter with zero changes to the use case or controller.
**Alternatives rejected:** querying Prisma directly from the service (couples the use case to storage;
blocks the engine swap).

## D3 — Visibility enforced as read-side predicates
**Decision:** tenant scope + published-only + not-soft-deleted are applied in the query
(`{ tenantId, lifecycleState:'published', deletedAt:null }`), and verified by an invariant test.
**Why:** Art. IV/V — a learner must never see drafts or other organizations' courses. Enforcing it at the
query keeps it impossible to leak regardless of caller.
**Alternatives rejected:** filtering in the controller/UI (leaky, easy to forget); a database view (extra
migration for a thin slice).

## D4 — Keyword match: case-insensitive substring now, fuzzy later
**Decision:** `q` matches `title OR description` with Prisma `contains` + `mode: 'insensitive'`.
**Why:** good-enough relevance for a small catalogue without a search engine; covers FR-001/005-keyword.
**Alternatives rejected (inferred):** Postgres full-text (`tsvector`/GIN) or trigram fuzzy match — better
typo tolerance (FR-007/SC-008) but premature before the dedicated engine; deferred as a follow-up.

## D5 — Pagination + stable order
**Decision:** `normalizePageParams` for defaults; `page`/`limit` via skip/take; `total` via a parallel
count; `ORDER BY publishedAt DESC`.
**Why:** Art. X pagination + a deterministic order so paging never skips/duplicates (FR-006).
**Alternatives rejected:** cursor pagination — heavier than needed for the P1 list; offset paging is fine
at this scale.

## D6 — Deferred to documented follow-ups
Async outbox-driven indexer + BullMQ queue/DLQ + `index_update` ledger (FR-002/010/011), dedicated search
engine with fuzzy/per-language ranking (FR-007/012, SC-008), `GET /v1/search` + `/suggest` + admin
cross-type search (P2/P3), people/lesson/org search + consent gate (FR-014), and per-person rate limiting
(FR-013) are all recorded as follow-ups rather than built — keeping the P1 slice small while leaving the
extension points (the `SearchPort`) in place.
