Turn discovery into a conversion engine. Feature 014 (catalog search) shipped a learner course search behind a SearchPort, but the only adapter today is a Postgres case-insensitive substring match ordered by publish recency — unranked, typo-intolerant, no facets, no typeahead, no per-language matching, and reading live state at query time rather than from a real index. This slice replaces that adapter with a true search engine behind the same port, closing the relevance/forgiveness/facets/typeahead/async-indexing gaps 014 explicitly deferred (FR-002, FR-005, FR-007, FR-010, FR-011, FR-012 and SC-007/SC-008).

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want catalogue search that ranks the most relevant courses first and still finds what I meant when I mistype, so that I land on the right course in seconds.
    Acceptance: Given courses whose titles/descriptions match my keyword to different degrees, When I search, Then the strongest matches rank above weaker ones; Given I type a single-character typo or a partial word, Then the intended course still appears near the top.
- P2: As a learner, I want to narrow results by level, language, price band, and category, and to see how many courses fall under each option, so that I can filter to exactly what fits me.
    Acceptance: Given a result set, When I apply one or more facet filters, Then results narrow to matches and each facet shows live counts reflecting the current query; combining facets with the keyword works.
- P3: As a learner, I want suggestions as I type, so that I can pick a course or refine my query without finishing typing.
    Acceptance: Given I have typed at least a couple of characters, When I pause, Then I see a short ranked list of matching course titles/suggestions; selecting one runs the search.

Capabilities to build:
- A search-engine adapter (e.g. OpenSearch/Meilisearch) implementing 014's SearchPort, replacing/superseding the Postgres substring adapter for the catalogue.
- Relevance ranking blending textual match strength with course quality signals (course rating from 048).
- Fuzzy/typo tolerance and partial-word matching.
- Faceted filters with live counts: level, language, price band, category/subject.
- Typeahead/autocomplete suggestions.
- Per-language analyzers/matching rules (at minimum English and Hindi).
- Asynchronous indexing off the request path, driven by course change events via the 003 outbox: reliable, retryable, idempotent; search keeps serving already-indexed results while indexing lags.

Dependencies:
- Extends 014 (catalog & search) — same SearchPort, same tenant-scoping and visibility rules (published, in-tenant only).
- Depends on 003 (jobs & events foundation) for the outbox change-event stream, reliable retried jobs, and DLQ that drive async indexing.
- Depends on 048 (course ratings) for the rating signal that feeds ranking; if ratings are absent, ranking falls back to text relevance + publish recency.

Open questions:
- Which languages need their own analyzers at launch (English + Hindi only, or additional regional languages)?
- How heavily should course rating influence ranking versus textual relevance, and should low-rated-but-exact-title matches still rank first?
- Price-band facet: fixed buckets (free / under ₹X / ₹X–₹Y / above) or dynamic ranges?
- Should typeahead suggest only course titles, or also categories/instructors?

Implements SEARCH-ENGINE; satisfies Articles IV, VII, VIII, X, XIII.
