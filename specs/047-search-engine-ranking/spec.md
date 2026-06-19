# Feature Specification: Catalog Search Engine & Ranking

**Feature ID:** `047-search-engine-ranking`
**Status:** Draft
**Inputs:** `speckit-prompts/047-search-engine-ranking/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Turn catalogue discovery into a conversion engine: rank the most relevant courses first, forgive
misspellings, let learners filter by level, language, price, and category with live counts, and suggest
as they type — so a learner reaches the right course in seconds instead of scrolling an unranked list.

> **Context (why this slice exists):** Feature `014-catalog-search` shipped learner course search behind
> a search-service port, but the only adapter delivered reads live published-course state and matches the
> keyword as a case-insensitive substring over title/description, ordered by publish recency. `014`
> explicitly deferred a dedicated engine and marked relevance ranking, fuzzy/typo tolerance, facet
> filters (level/language/category/status), typeahead/suggest, per-language matching, and async
> outbox-driven indexing as follow-ups (its FR-002, FR-005, FR-007, FR-010, FR-011, FR-012 and SC-007,
> SC-008). This slice closes exactly that gap by replacing the substring adapter with a real search
> engine behind the **same** port — preserving `014`'s tenant-scoping and "published, in-tenant only"
> visibility — while consuming the `003` outbox change-event stream to index asynchronously, and folding
> the course rating signal from `048` into ranking.

## Clarifications

### Session 2026-06-20

- Q: Which languages need their own matching/analysis rules at launch (FR-006)? → A: **English and Hindi at launch, configurable to add regional languages without code change** — every other supported locale falls back to a neutral, accent- and case-insensitive analyzer (covers the i18n set from feature 007 while keeping the launch surface small and India-relevant).
- Q: How strongly should a course's rating influence ranking versus textual relevance (FR-007)? → A: **Textual relevance dominates; rating is a bounded, configurable tie-breaker/boost (default cap ≈ 10–15% of the score) that can never lift a weak textual match above a materially stronger one** — a low-rated exact-title match still ranks above a high-rated weak match (prevents popularity gaming from burying the obviously-intended course).
- Q: Should the price-band facet use fixed buckets or ranges computed from the result set (FR-016)? → A: **Fixed, configurable INR price buckets — Free / Under ₹500 / ₹500–₹1,999 / ₹2,000–₹4,999 / ₹5,000+** (the default boundaries are operator-configurable; stable buckets give predictable, comparable filters across queries, unlike result-set-dependent ranges).
- Q: Does indexing carry minor-learner PII or only course metadata? → A: **Course metadata only** — the searchable index holds no learner personal data; visibility/age context is applied at query time from the searcher's authorization context (keeps DPDP/minor data out of the search store, Articles V/VI).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want catalogue search that ranks the most relevant courses first and
  still finds what I meant when I mistype, so that I land on the right course in seconds.
  - Acceptance (Given/When/Then):
    - **Given** several published courses match my keyword to different degrees, **When** I search,
      **Then** the courses whose title/description match most strongly appear above the weaker matches,
      and the order is stable across pages of the same query.
    - **Given** I type a single-character typo or only part of a word, **When** I search, **Then** the
      course I meant is still returned and ranked near the top rather than missing entirely.
    - **Given** a course was just published, **When** background indexing has caught up, **Then** it
      appears in results without anyone rebuilding anything; **and Given** I search while indexing is
      still catching up, **Then** I never see an error — at most the newest course is briefly missing.

- **P2:** As a learner, I want to narrow results by level, language, price, and category and see how many
  courses fall under each option, so that I can filter to exactly what fits me.
  - Acceptance (Given/When/Then):
    - **Given** a result set, **When** I apply one or more filters (level, language, price band,
      category), **Then** the results narrow to only matching courses, combined with my keyword.
    - **Given** I am choosing filters, **When** I view the available options, **Then** each option shows
      a live count of how many courses in the current query fall under it, and selecting an option that
      would return nothing is reflected by a count of zero rather than a broken result.

- **P3:** As a learner, I want suggestions as I type, so that I can pick a course or refine my query
  without finishing the word.
  - Acceptance (Given/When/Then):
    - **Given** I have typed at least a couple of characters, **When** I pause, **Then** I see a short,
      ranked list of matching course titles or query suggestions drawn only from courses I am allowed to
      see in my organization.
    - **Given** a suggestion, **When** I select it, **Then** a full search runs for that selection.

## Functional requirements

- **FR-001:** The system MUST rank course search results by relevance to the keyword, so that stronger
  matches appear above weaker ones, rather than returning matches in a single fixed order.
- **FR-002:** The system MUST tolerate minor misspellings and partial words, returning and sensibly
  ranking close matches so a learner who mistypes still finds the intended course.
- **FR-003:** The system MUST let a learner narrow results by facet filters — at minimum level, language,
  price band, and category — and MUST allow combining any of these with the keyword and with each other.
- **FR-004:** The system MUST present, for each facet, a live count of how many courses in the current
  query match each option, so the learner sees the effect of a filter before applying it.
- **FR-005:** The system MUST offer typeahead suggestions once a learner has typed a short minimum number
  of characters, drawn only from courses the learner is permitted to see, and selectable to run a search.
- **FR-006:** The system MUST apply language-appropriate matching and ranking rules per supported
  language, so that a search in a supported language respects that language's word-matching behavior.
  At launch the system MUST ship dedicated, language-aware analysis for **English and Hindi**; every
  other supported locale MUST fall back to a neutral, case- and accent-insensitive analyzer. The set of
  languages with dedicated analysis MUST be **configurable** so additional regional languages can be
  enabled without a code change.
- **FR-007:** The system MUST factor a course's quality signal (its rating) into ranking alongside
  textual relevance, so that, among comparable textual matches, better-rated courses tend to rank higher.
  Textual relevance MUST dominate: rating contributes only a **bounded, configurable boost** (default
  capped at roughly 10–15% of the relevance score) applied as a tie-breaker among comparable textual
  matches, and MUST NOT let a weak textual match outrank a materially stronger one — so a low-rated
  exact-title match always ranks above a high-rated weak match.
- **FR-008:** The system MUST fall back gracefully when the rating signal is absent for a course (e.g. no
  ratings yet), ranking it by textual relevance and recency without penalizing it as if poorly rated.
- **FR-009:** The system MUST keep the searchable representation of courses up to date in the background
  in response to course changes (published, edited, unpublished, removed), so that updating search never
  delays the action that caused the change and never slows the main search request path.
- **FR-010:** The system MUST make background indexing reliable and automatically retryable, so that a
  transient failure to index one change does not permanently leave a course missing or stale in search.
- **FR-011:** The system MUST process repeated or duplicated indexing of the same change safely
  (idempotent), so that re-processing a change does not duplicate or corrupt a course's search entry.
- **FR-012:** The system MUST continue to serve searches, returning whatever is already indexed, even
  when background indexing is delayed or temporarily unavailable, rather than failing the search.
- **FR-013:** The system MUST cease to return a course once it is unpublished or removed, after
  background indexing has caught up.
- **FR-014:** The system MUST restrict every search, facet count, and suggestion to courses belonging to
  the searcher's organization that the searcher is permitted to see (published, non-removed), never
  surfacing another organization's courses or counts.
- **FR-015:** The system MUST return results in pages with a stable ordering for a given query, so a
  learner can move through a large result set without items being skipped or duplicated between pages.
- **FR-016:** The price-band facet MUST group courses into **fixed, configurable price buckets** using
  the platform's INR display currency, with default boundaries of **Free / Under ₹500 / ₹500–₹1,999 /
  ₹2,000–₹4,999 / ₹5,000+**. The buckets MUST be stable across queries (not recomputed from the current
  result set) so filters stay predictable and comparable, while the boundary values remain
  operator-configurable.

## Key entities (plain-language business concepts)

- **Searchable Course:** the indexed view of a published course holding only what is needed to find,
  rank, filter, and display it — title, description/summary, slug, publish time, organization, level,
  language, price, category, and its current rating signal.
- **Search Query:** a learner's request — the keyword, the chosen facet filters, the requested page and
  page size, and the searcher's organization and language — which together determine what may be
  returned and in what order.
- **Search Result:** a single matching course returned with its relevance position and the minimal detail
  needed to recognize and open it.
- **Facet:** a filterable attribute of courses (level, language, price band, category) together with the
  set of available options and the live count of matching courses for each, relative to the current query.
- **Suggestion:** a short, ranked typeahead entry (a course title or query completion) offered as the
  learner types, restricted to courses the learner may see.
- **Index Update:** a queued instruction to add, refresh, or remove one course in the searchable set in
  response to a course change, carrying enough information to be applied safely even if delivered more
  than once.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 95% of searches return their first page of results within 1 second, including when facet
  counts are requested.
- **SC-002:** A search containing a single-character typo in a keyword still returns the intended course
  in the top 10 results at least 90% of the time for titles of 3 or more words.
- **SC-003:** Among results matching a keyword equally well on text, a better-rated course ranks at or
  above a worse-rated one at least 90% of the time across the test suite.
- **SC-004:** Typeahead suggestions appear within 300 milliseconds of the learner pausing, 95% of the time.
- **SC-005:** Every facet count shown equals the actual number of courses that the corresponding filter
  would return for the current query, 100% of the time across the test suite.
- **SC-006:** 0 search results, facet counts, or suggestions from another organization, and 0 courses the
  searcher may not see, are ever surfaced, across the full test suite.
- **SC-007:** 99% of course changes (publish, edit, unpublish, remove) are reflected in search within 60
  seconds of the change.
- **SC-008:** 100% of searches still return already-indexed results while background indexing is delayed,
  with 0 searches failing because indexing is behind.
- **SC-009:** Re-processing the same course change at least 3 times produces exactly 1 search entry for
  that course (no duplicates).
- **SC-010:** A learner can go from typing a keyword to opening a matching course in no more than 3 actions.

## Assumptions

- Assumes feature 014 (catalog search) is delivered (provides the search-service port, the tenant-scoped
  paginated course-search contract, and the "published, in-tenant only" visibility rule this slice
  preserves while swapping the backing engine behind the same port).
- Assumes feature 003 (jobs & events foundation) is delivered (provides reliable retried background jobs,
  dead-letter handling, and the outbox change-event stream that drives async indexing off the request
  path; this slice subscribes as the sole owner of course-change → index-update).
- Assumes feature 048 (course ratings) is delivered (provides the per-course rating signal that feeds
  ranking); where a course has no rating yet, ranking falls back to textual relevance and recency
  without penalty (FR-008). If 048 is not yet present, ranking proceeds on text relevance + recency alone.
- Assumes feature 006 (tenancy & organizations) and feature 008 (auth, identity & authorization) supply
  the organization scope and the role/visibility context that decide what each searcher may see.
- Assumes feature 007 (i18n) and the platform's display-currency behavior (INR-aware) supply the
  language set and currency used for per-language analyzers and the price-band facet respectively.
- As-built decision being superseded: 014's default backend reads live published-course state with a
  substring match ordered by publish recency. This slice introduces a real searchable index and
  asynchronous indexing, so a small, bounded catch-up window (target within 60 seconds) now exists by
  design where none existed before.
- Resolved in clarification (Session 2026-06-20): per-language analyzer scope is English + Hindi at
  launch with a neutral fallback and a configurable language set (FR-006); rating contributes only a
  bounded, configurable boost that never overrides materially stronger textual relevance (FR-007); the
  price-band facet uses fixed, configurable INR buckets (FR-016). The searchable index holds course
  metadata only and carries no learner personal data — visibility and age context are applied at query
  time from the searcher's authorization context.

**Implements** SEARCH-ENGINE; **satisfies** Articles IV, VII, VIII, X, XIII (and Articles V, XI, XII
enforced via the inherited Definition of Done).

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
