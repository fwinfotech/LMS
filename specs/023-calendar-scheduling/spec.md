# Feature Specification: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`
**Status:** Implemented
**Inputs:** `speckit-prompts/023-calendar-scheduling/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

A unified calendar gives every learner one place to see the deadlines from the courses they are
enrolled in — each shown as an absolute moment that renders in the viewer's own timezone — plus a
personal feed they can subscribe to from an outside calendar app, so nobody misses a due date.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want a single calendar that shows every assessment due date from the
  courses I am enrolled in, displayed in my own timezone, so that I always know what is due and when.
  - Acceptance (Given/When/Then):
    - Given I am enrolled in two courses with upcoming assessment due dates, When I open my calendar,
      Then I see an entry for each due date labelled with the assessment and its course, with no
      entries from courses I am not enrolled in.
    - Given an assessment due date is stored as a specific moment in time, When I view it from a device
      set to a different timezone than the instructor's, Then the entry corresponds to my own timezone.
    - Given I view my upcoming items, When the list renders, Then items are ordered earliest-first.

- **P3:** As a learner, I want a subscribable calendar feed so my LMS deadlines appear in my own
  calendar app alongside the rest of my schedule.
  - Acceptance (Given/When/Then):
    - Given I request my calendar feed, When I add its link to an external calendar app, Then my
      upcoming deadlines appear there and refresh as my schedule changes.
    - Given I am not authenticated, When the feed is requested without valid credentials, Then no
      calendar data is returned.

- **P2 (specified, not yet built — see Assumptions/gaps):** As a learner, I want a reminder before an
  item is due, so that I have time to act, delivered at most once per item per lead time.

## Functional requirements

- **FR-001:** The system MUST present each person a calendar of the items relevant to them — assessment
  due dates drawn only from the courses they are enrolled in.
- **FR-002:** The system MUST scope every calendar to a single organization, so a person never sees
  items belonging to another organization.
- **FR-003:** The system MUST store every calendar moment as an absolute point in time and render it in
  the viewing person's timezone.
- **FR-004:** The system MUST provide an upcoming-items list ordered earliest-first.
- **FR-005:** The system MUST associate each calendar item with its assessment title and originating
  course so the viewer can identify it.
- **FR-006:** The system MUST exclude items that are not visible to the learner — unpublished
  assessments, assessments without a due date, and soft-deleted assessments MUST NOT appear.
- **FR-010:** The system MUST provide each person a subscribable calendar feed (iCalendar format) that
  reflects their upcoming items and stays current as their schedule changes.
- **FR-011:** The system MUST require the requesting person's own authenticated identity for their feed
  and MUST return no calendar data to an unauthenticated request.
- **FR-006a (P2, specified — not built):** The system MUST send a reminder ahead of an item's moment to
  people who have reminders enabled. [NEEDS CLARIFICATION: deferred — reminders not implemented]
- **FR-007 (P2, specified — not built):** The system MUST deliver at most one reminder per person, per
  item, per configured lead time, even when reminder processing runs more than once.
- **FR-008 (P2, specified — not built):** The system MUST recompute or cancel a pending reminder when
  the underlying item's date changes or the item is removed, and MUST NOT send a past-dated reminder.
- **FR-012 (P3, specified — not built):** The system MUST let a person reset a feed token so the prior
  link stops working. [NEEDS CLARIFICATION: feed currently session-authenticated, not token-gated]
- **FR-014:** The system MUST present calendar labels and relative-time phrasing in the viewer's chosen
  language (frontend rendering).

## Key entities (plain-language business concepts)

- **Calendar item:** one dated thing shown on a person's calendar — derived (not owned) from an
  assessment due date. Has a title, a type (`assessment_due`), an exact moment (`dueAt`, UTC), and the
  course it belongs to.
- **Source reference:** the originating assessment record a calendar item mirrors; when the assessment
  changes (date, publish state, deletion), the calendar reflects it on the next read.
- **Personal feed:** a per-person view of their upcoming items in iCalendar format, served only to the
  authenticated owner.
- **Reminder / Reminder preference / Feed token (specified, not built):** the reminder scheduler, dedup
  ledger, and rotatable feed token described in the plan were not implemented in this slice.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A learner enrolled in multiple courses can open their calendar and see all relevant
  deadlines in 1 action, with 100% of entries shown for enrolled courses and 0% from unenrolled courses.
- **SC-002:** For a learner and an instructor in timezones 12 hours apart viewing the same deadline, the
  displayed local day/time is correct for each of them in 100% of cases.
- **SC-005:** A person can obtain and subscribe to their personal feed, and a feed request without the
  person's authentication returns calendar data in 0% of cases.
- **SC-006:** Soft-deleted, unpublished, or due-date-less assessments appear on the calendar in 0% of
  cases.

## Assumptions

- Assumes feature 015 (enrollment & access) is delivered — provides `listMine` (who is enrolled in which
  course), scoped to one organization.
- Assumes feature 017 (assessments & quizzes) is delivered — provides assessment due dates (`dueAt`) with
  UTC semantics, the primary and (in this slice) sole deadline source.
- Assumes feature 007 (i18n & localization) is delivered — provides each person's language and timezone
  for correct frontend display.
- This feature reads from existing assessment due-dates rather than letting people create free-form
  entries; it owns no source-of-truth deadlines.
- **Scope reduction from the plan (gaps):** the P2 reminder pipeline (BullMQ delayed jobs, dedup ledger,
  preferences, stale-date cancellation, 021 fan-out), the outbox projection consumer + `CalendarItem`
  read-model table, token-gated/rotatable feed, Redis cache/ETag, month-view filtering, and enrollment/
  course events (only `assessment_due` is surfaced) were specified but NOT built in this slice. The
  delivered feature is a live aggregation read model (no projection table) over assessments.

**Implements** CAL; **satisfies** Articles VII, XV (XV via UTC-store/tz-render; VII partially — async
reminder pipeline deferred).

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
