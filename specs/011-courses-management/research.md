# Research: Courses Management

**Feature ID:** `011-courses-management`

Key decisions made while building the course shell + draft→published lifecycle. Brief; grounded in the
shipped implementation.

## D1 — Where the publish required-content rule lives
**Decision:** in the domain — `unmetPublishRequirements` (pure policy) plus `Course.publish()` which
re-checks the base rule and refuses with `CourseNotPublishableError(unmet)`.
**Why:** this is the first Art-II safety invariant owner; the rule must be enforced regardless of caller
and must be unit-testable in isolation and covered by `test:invariants:gate`.
**Rejected:** validating only in the controller/use case — would let any other call path publish an
incomplete course.

## D2 — Idempotency & "exactly one announcement" under concurrency
**Decision:** aggregate-state idempotency (`publish()`/`unpublish()` no-op when already in the target
state) **plus** an optimistic-concurrency `version` column compared on `save`; a lost race throws
`CourseConcurrencyError`.
**Why:** adversarial review (5 dims × 2 skeptics) found a CRITICAL — in-memory-only idempotency let two
concurrent publishes both emit `CoursePublished`. The version compare-and-set guarantees exactly one
state transition, hence exactly one outbox event (FR-013, SC-004).
**Rejected:** request-keyed `Idempotency-Key` store (extra infra, no added safety here); DB advisory
locks (heavier, less portable than a version compare).

## D3 — Cross-feature publish rules without depending on 012
**Decision:** a `CourseContentRegistry` (inversion) that content features call at module init to
contribute extra `unmetContent(tenantId, courseId)` reasons; default = no extra rules. The use case
merges base + extra reasons and reports them together.
**Why:** 011 owns the course shell and must not depend on 012 (lessons). 012 registers "each section
needs a published lesson" without 011 knowing about lessons. Same pattern as 009's SubjectDataRegistry.
**Rejected:** hard-coding the lesson rule in 011 (inverts dependency direction, couples shell to lessons).

## D4 — Event emission via the transactional outbox
**Decision:** `CourseCreated`/`CoursePublished`/`CourseUnpublished` are written with `appendToOutbox`
inside the same Prisma transaction as the state change; the course feature never calls catalog/search or
notifications directly. Catalog (014) is the single downstream subscriber for `CoursePublished`.
**Why:** Art. XIV — state changes via outbox, one subscriber owns each event; no dual-write risk.

## D5 — Human-readable address policy
**Decision:** slug generated from the title at creation; tenant-unique via `@@unique([tenantId, slug])`;
collisions resolved with a numeric suffix (`-2`, `-3`, …) and a bounded create-retry on a lost race
(P2002 → `SlugTakenError`). Owner may change the slug **only while a draft**, re-checked for uniqueness.
**Why:** resolves the FR-002 clarification (mutable while draft, never reuses an existing address);
keeps addresses stable for navigation/sharing once published.
**Rejected:** immutable-after-creation slugs (too rigid for draft authoring); global (cross-tenant)
uniqueness (unnecessary and leaks tenant size).

## D6 — Section storage & reconcile
**Decision:** `PUT /sections` replaces the ordered structure; the repo reconciles course-scoped —
delete sections not in the request, then update-or-create each by id; a foreign/colliding id matches 0
rows and is created fresh.
**Why:** an adversarial MED found duplicate/foreign ids could collapse two inputs onto one row or
hijack another course's section; course-scoping prevents both.
**Rejected:** blind upsert by id (cross-course hijack); full delete-then-insert (loses stable ids /
churns positions unnecessarily).

## Open / deferred
- Co-instructor / collaborator authoring is **not** built — single owner + org-admin override only.
- Per-section content depth beyond "≥ 1 section" is contributed by 012 via the registry, not by 011.
