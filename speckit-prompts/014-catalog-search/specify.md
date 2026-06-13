Learners and administrators can quickly find courses, lessons, people, and organizations through a single fast search experience with relevant filters, so that they discover what to learn or whom to manage without waiting and without the act of keeping search up to date ever slowing down the rest of the platform.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to search the course catalogue by keyword and filter the results, so that I can find a course to enrol in within seconds.
    Acceptance (Given/When/Then):
    - Given published courses exist in my organization, When I search for a word that appears in a course's title or description, Then I get a ranked list of matching courses, each showing enough detail to choose one, returned promptly.
    - Given I have a long result list, When I apply filters (such as subject/category, level, or language) and request the next page, Then the results narrow accordingly and I can page through them in a stable order.
    - Given a course was just published, When the background indexing has caught up, Then it appears in search results without anyone manually rebuilding anything; and Given I search while it is still catching up, Then I never see an error — at most the newest item is briefly missing.
- P2: As an administrator, I want to search across courses, lessons, people, and organizations with type and status filters, so that I can locate any record while managing the platform.
    Acceptance: Given records of multiple kinds in my organization, When I search and filter by record type and status, Then I see matching results grouped or labelled by kind, restricted to my organization only; Given I lack permission to see a kind of record, Then those results never appear for me.
- P3: As any searcher, I want forgiving search that tolerates typos, partial words, and my language, so that I still find what I meant.
    Acceptance: Given I mistype a word or type only part of it, When I search, Then close matches are still returned and ranked sensibly; Given I search in a supported language, Then results respect that language's matching rules.

Functional requirements:
- FR-001: The system MUST let an authorized person search for courses, lessons, people, and organizations by free-text keyword and return a ranked list of matching results.
- FR-002: The system MUST keep the search index up to date in the background, driven by changes to the underlying records (such as a course being published, edited, or removed), so that updating the index never delays the action that caused the change and never slows the main request path.
- FR-003: The system MUST ensure search results for a person are limited to records belonging to that person's organization, with no result from any other organization ever returned.
- FR-004: The system MUST exclude from a person's results any record that person is not permitted to see (for example, unpublished courses for a learner, or records outside their role's visibility).
- FR-005: The system MUST allow results to be narrowed by relevant filters — at minimum record type, and for courses: category/subject, level, language, and publication status — and MUST allow combining filters with the keyword.
- FR-006: The system MUST return results in pages with a stable ordering, so a person can move through a large result set without items being skipped or duplicated between pages.
- FR-007: The system MUST rank results by relevance to the keyword, and MUST tolerate minor misspellings and partial words so that close matches are still found.
- FR-008: The system MUST reflect a record's removal or unpublishing by ceasing to return it in results once background indexing has caught up.
- FR-009: The system MUST continue to serve search requests, returning whatever is already indexed, even when background indexing is delayed or temporarily unavailable, rather than failing the search.
- FR-010: The system MUST make background indexing reliable and automatically retryable, so that a transient failure to index one change does not permanently leave a record missing or stale in search.
- FR-011: The system MUST process repeated or duplicated indexing of the same change safely, so that re-processing a change at least once more does not corrupt or duplicate a record's entry in the index.
- FR-012: The system MUST respect each searcher's language when matching and ranking text, applying that language's word-matching rules where supported. [NEEDS CLARIFICATION: which languages need language-specific matching rules at launch — English and Hindi only, or additional regional languages?]
- FR-013: The system MUST limit how often any one person may issue searches, so that heavy search use by one person cannot degrade the experience for others.
- FR-014: The system MUST keep personal-data results (people) visible only to those authorized to view them and MUST honor the platform's consent behavior for exposing a person's personal data through search.

Key entities (plain-language business concepts, with key attributes/relationships):
- Searchable Record: a representation of an indexed item (a course, lesson, person, or organization) holding only the fields needed to find and display it — such as title, summary, type, status, category, level, language, owner, and the organization it belongs to.
- Search Query: a person's request to search — the keyword, the chosen filters, the requested page, and the searcher's organization, role, and language, which together determine what may be returned.
- Search Result: a single matching record returned to a searcher, with a relevance ranking and the minimal detail needed to recognize and open it.
- Index Update: a queued instruction to add, refresh, or remove one record in the search index in response to a change to the underlying record; carries enough information to be applied safely even if delivered more than once.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 95% of searches return their first page of results within 1 second.
- SC-002: 0 search results from another organization are ever returned, across the full test suite.
- SC-003: 0 records a searcher is not permitted to see appear in that searcher's results, across the full test suite.
- SC-004: 99% of record changes (publish, edit, remove) are reflected in search results within 60 seconds of the change.
- SC-005: A learner can go from typing a keyword to opening a matching course in no more than 3 actions.
- SC-006: 100% of searches still return already-indexed results even while background indexing is delayed, with 0 searches failing because indexing is behind.
- SC-007: Re-processing the same record change at least 3 times produces exactly 1 entry for that record in search results (no duplicates).
- SC-008: A search containing a single-character typo in a keyword still returns the intended record in the top 10 results at least 90% of the time for titles of 3 or more words.

Assumptions:
- Assumes feature 003 (jobs & events foundation) is already delivered (provides reliable background processing, retries, dead-letter handling, and the change-event stream that drives indexing off the request path).
- Assumes feature 011 (courses management) is already delivered (provides courses, their publish lifecycle, and the change events that mark a course searchable or no longer searchable).
- Assumes feature 012 (lessons & content) is already delivered (provides lessons and their content to be made searchable).
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization that scopes every search and every indexed record).
- Assumes feature 008 (auth, identity & authorization) supplies the role and permission context that decides what a searcher may see; where richer permissions are not yet present, visibility defaults to publication status and organization membership.
- Assumes feature 009 (consent & compliance) governs exposing a person's personal data through people-search; where 009 is not yet present, personal-data results default to the platform's consent behavior.
- Default per-person search rate limits and the default catch-up target (within 60 seconds) are platform defaults; the per-language matching scope is flagged above as [NEEDS CLARIFICATION].

Implements SRCH; satisfies Articles VII, XII.
