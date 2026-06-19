# Feature Specification: Catalog Search

**Feature ID:** `014-catalog-search`
**Status:** Implemented
**Inputs:** `speckit-prompts/014-catalog-search/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Learners and administrators find courses (and, in the full vision, lessons, people, and organizations)
through a single fast search experience with relevant filters, so they discover what to learn or whom to
manage without waiting — and without keeping search up to date ever slowing the rest of the platform.

> **As-built scope note.** This slice ships the P1 learner catalogue search: tenant-scoped, paginated,
> keyword-filtered discovery of **published courses** behind a search-service port (a Postgres default
> adapter today). Cross-type admin search (P2), typo/partial typeahead and suggest (P3/FR-007),
> async outbox-driven indexing, and a dedicated search engine are **documented follow-ups (inferred)** —
> the requirements below describe the full intended behavior, with as-built status marked per item.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to search the course catalogue by keyword and filter the results, so
  that I can find a course to enrol in within seconds. **(Built.)**
  - Acceptance (Given/When/Then):
    - Given published courses exist in my organization, When I search for a word that appears in a
      course's title or description, Then I get a ranked list of matching courses, each showing enough
      detail to choose one, returned promptly.
    - Given I have a long result list, When I request the next page, Then I can page through the results
      in a stable order without items being skipped or duplicated.
    - Given a course was just published, When I search, Then it appears in results without anyone
      manually rebuilding anything; and Given I search while a record is still catching up, Then I never
      see an error — at most the newest item is briefly missing.
- **P2:** As an administrator, I want to search across courses, lessons, people, and organizations with
  type and status filters, so that I can locate any record while managing the platform. **(Follow-up,
  inferred.)**
  - Acceptance: Given records of multiple kinds in my organization, When I search and filter by record
    type and status, Then I see matching results labelled by kind, restricted to my organization only;
    Given I lack permission to see a kind of record, Then those results never appear for me.
- **P3:** As any searcher, I want forgiving search that tolerates typos, partial words, and my language,
  so that I still find what I meant. **(Follow-up — case-insensitive substring match ships today; fuzzy
  typo tolerance arrives with the dedicated engine, inferred.)**
  - Acceptance: Given I mistype or type only part of a word, When I search, Then close matches are still
    returned and ranked sensibly; Given I search in a supported language, Then results respect that
    language's matching rules.

## Functional requirements

- **FR-001:** The system MUST let an authorized person search for courses by free-text keyword and return
  a list of matching results. *(Built for courses; lessons/people/organizations are follow-ups.)*
- **FR-002:** The system MUST keep search up to date in response to changes to the underlying records
  (publish, edit, remove) so that updating search never delays the action that caused the change and
  never slows the main request path. *(As-built: the default adapter reads live published-course state at
  query time, so changes are reflected immediately and the request path is never blocked; async
  outbox-driven indexing into a dedicated engine is the documented follow-up, inferred.)*
- **FR-003:** The system MUST ensure search results are limited to records belonging to the searcher's
  organization, with no result from any other organization ever returned. *(Built.)*
- **FR-004:** The system MUST exclude any record the searcher is not permitted to see — for a learner,
  unpublished courses. *(Built: only published, non-deleted courses are returned.)*
- **FR-005:** The system MUST allow results to be narrowed by relevant filters — at minimum a keyword
  over title and description. *(Built for keyword; record type, category/subject, level, language, and
  status filters are follow-ups, inferred.)*
- **FR-006:** The system MUST return results in pages with a stable ordering, so a person can move
  through a large result set without items being skipped or duplicated between pages. *(Built: ordered by
  publish recency with page/limit paging and a total count.)*
- **FR-007:** The system MUST rank results by relevance to the keyword and tolerate minor misspellings
  and partial words. *(As-built: case-insensitive substring match over title/description; fuzzy/typo
  ranking is a follow-up with the dedicated engine, inferred.)*
- **FR-008:** The system MUST cease to return a record once it is removed or unpublished. *(Built:
  unpublished and soft-deleted courses are excluded at query time.)*
- **FR-009:** The system MUST continue to serve search requests, returning whatever is already available,
  even when background indexing is delayed, rather than failing the search. *(Trivially held by the
  read-live default adapter; remains a guarantee for the future engine, inferred.)*
- **FR-010:** The system MUST make background indexing reliable and automatically retryable, so a
  transient failure does not permanently leave a record missing or stale. *(Follow-up — applies to the
  future outbox-driven indexer, inferred.)*
- **FR-011:** The system MUST process repeated/duplicated indexing of the same change safely (idempotent),
  so re-processing does not duplicate a record's entry. *(Follow-up — applies to the future indexer,
  inferred.)*
- **FR-012:** The system MUST respect each searcher's language when matching and ranking text.
  [NEEDS CLARIFICATION: which languages need language-specific matching at launch — English and Hindi
  only, or additional regional languages?] *(Follow-up, inferred.)*
- **FR-013:** The system MUST limit how often any one person may issue searches, so heavy use by one
  person cannot degrade others. *(As-built: search rides behind authenticated access; per-person search
  rate limiting is a documented follow-up, inferred.)*
- **FR-014:** The system MUST keep personal-data results (people) visible only to those authorized and
  honor consent for exposing a person's personal data through search. *(Follow-up — people-search is not
  yet shipped, inferred.)*

## Key entities (plain-language business concepts)

- **Searchable Record:** the indexed view of a course — title, summary/description, slug, publish time,
  and the organization it belongs to — holding only the fields needed to find and display it. *(In the
  full vision this generalizes to lessons, people, and organizations.)*
- **Search Query:** a person's request — the keyword, the requested page and page size, and the
  searcher's organization, which together determine what may be returned.
- **Search Result:** a single matching course returned to a searcher, with the minimal detail needed to
  recognize and open it (id, slug, title, description, publish time).
- **Index Update:** *(follow-up)* a queued instruction to add, refresh, or remove one record in response
  to a change, carrying enough information to be applied safely even if delivered more than once.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** 95% of searches return their first page of results within 1 second.
- **SC-002:** 0 search results from another organization are ever returned, across the full test suite.
- **SC-003:** 0 records a searcher is not permitted to see (e.g. drafts for a learner) appear in that
  searcher's results, across the full test suite.
- **SC-004:** 99% of record changes (publish, edit, remove) are reflected in search within 60 seconds of
  the change. *(As-built: reflected immediately, since the default adapter reads live state.)*
- **SC-005:** A learner can go from typing a keyword to opening a matching course in no more than 3
  actions.
- **SC-006:** 100% of searches still return already-available results even while background indexing is
  delayed, with 0 searches failing because indexing is behind.
- **SC-007:** Re-processing the same record change at least 3 times produces exactly 1 entry for that
  record (no duplicates). *(Follow-up — for the future idempotent indexer, inferred.)*
- **SC-008:** A search with a single-character typo still returns the intended record in the top 10 at
  least 90% of the time for titles of 3+ words. *(Follow-up — with the dedicated engine, inferred.)*

## Assumptions

- Assumes feature 003 (jobs & events foundation) is delivered (reliable background processing, retries,
  DLQ, outbox change-event stream — the substrate for the future async indexer).
- Assumes feature 011 (courses management) is delivered (courses, their publish lifecycle, slug, soft
  delete — the records this slice searches).
- Assumes feature 012 (lessons & content) is delivered (lessons to be made searchable later).
- Assumes feature 006 (tenancy & organizations) is delivered (the organization that scopes every search).
- Assumes feature 008 (auth, identity & authorization) supplies the role and tenant context that decides
  what a searcher may see; where richer permissions are absent, visibility defaults to publication status
  and organization membership.
- Assumes feature 009 (consent & compliance) governs people-search exposure where 009 is present;
  defaults to platform consent behavior otherwise.
- As-built decision: the default search backend reads live published-course state in the searcher's
  tenant, so no separate index/staleness exists yet; async outbox-driven indexing into a dedicated search
  engine, suggest/typeahead, fuzzy typo tolerance, cross-type admin search, people/lesson/org search,
  and per-person rate limiting are documented follow-ups.

**Implements** SRCH; **satisfies** Articles VII, XII (and Articles IV, V, X, XI, XIII enforced via the
inherited Definition of Done).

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
