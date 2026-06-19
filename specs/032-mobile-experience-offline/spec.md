# Feature Specification: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`
**Status:** Implemented
**Inputs:** `speckit-prompts/032-mobile-experience-offline/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give a learner a mobile app that keeps them learning even with no or unreliable connectivity: browse and
play courses on a phone, complete lessons offline, and have those completions sync back exactly once —
with no loss and no duplication — when the device reconnects.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a learner, I want to use the core mobile app while connected — a home surface, my
  courses, the course player, and certificates — so that I can learn from my phone with a calm, accessible
  experience.
  - Acceptance (Given/When/Then):
    - Given I open the app, When the home surface loads, Then I see my courses and a way to continue and to
      reach my certificates.
    - Given I open a course, When I play a lesson and finish it, Then my completion is recorded just as it
      is elsewhere on the platform.
    - Given I navigate the app, When I use larger text, a screen reader, or reduced motion, Then every
      screen remains usable in both light and dark appearance.

- **P2:** As a learner anticipating poor connectivity, I want to mark lessons complete and study without a
  connection, so that patchy networks never cost me my place. *(Built scope: offline completion capture.
  Lesson/media download is a documented follow-up — see Assumptions.)*
  - Acceptance (Given/When/Then):
    - Given I am offline, When I open a course and mark a lesson complete, Then the completion is captured
      on the device and shown as queued without needing the network.
    - Given a completion is captured offline, When I reopen the app, Then the queued completion survives the
      restart and is still shown as pending until it syncs.

- **P3:** As a learner who studied offline, I want my offline activity to sync back exactly once when I
  reconnect, so that I never lose work and never see duplicated or conflicting records.
  - Acceptance (Given/When/Then):
    - Given I completed lessons while offline, When my device regains connectivity and a sync runs, Then
      those completions are sent and merged into my record without creating duplicates and without losing
      earlier completions.
    - Given the same captured completion is sent more than once (e.g. after an interrupted sync), When it is
      received again, Then it has no additional effect on my record.
    - Given a send fails for one completion, When the sync runs, Then that completion is retained for the
      next attempt and the others still sync — a flaky connection never drops work.
    - Given I view my course progress, When activity is captured but not yet synced, Then it is clearly
      marked as queued/pending until it reconciles.

## Functional requirements

- **FR-001:** The system MUST provide a mobile experience covering, at minimum, a learner home surface, a
  course player, and certificates, faithful to the established product design.
- **FR-002:** The system MUST let a learner mark a lesson complete on a mobile device while offline and
  capture that completion on the device.
- **FR-003:** The system MUST retain captured offline completions on the device until they are confirmed
  synced, surviving app restarts.
- **FR-004:** The system MUST collapse duplicate captures of the same lesson into a single completion, so
  that re-marking a lesson (e.g. a double-tap) can never produce two completions.
- **FR-005:** The system MUST, when connectivity is available and a sync runs, replay captured completions
  into the learner's authoritative completion record idempotently, so that resending the same captured
  activity has no additional effect and earlier completions are never lost.
- **FR-006:** The system MUST keep a captured completion in the queue when its send fails, retrying it on a
  later sync, while still syncing the completions that succeed.
- **FR-007:** The system MUST treat a server response indicating the completion already exists as a
  successful, idempotent sync (the item is removed from the queue, not re-sent forever).
- **FR-008:** The system MUST show the learner which captured completions are still queued/pending versus
  recorded, and reflect offline-captured activity in the on-screen progress count.
- **FR-009:** The system MUST scope all content, progress, and completions a learner sees on mobile to the
  learner's own records within their organization, and MUST NOT expose another learner's or another
  organization's data.
- **FR-010:** The system MUST not weaken the platform's completion rules: a completion replayed from the
  device is subject to the same authority as one made anywhere else (enrolled-only, published-lesson-only,
  at-most-one per learner-and-lesson) and the device introduces no new completion authority of its own.
- **FR-011:** The system MUST present mobile screens accessibly — usable with larger text and a screen
  reader, sufficient contrast, light and dark appearance — and MUST localize displayed strings. *(inferred
  from @repo/ui-native + @repo/design-tokens consumption; full localization of mobile copy is a follow-up.)*
- *(mark ambiguities)* [NEEDS CLARIFICATION: offline conflict-resolution policy — last-writer,
  first-completion-wins, or server-authoritative — and the learner-facing messaging. Built default:
  server-authoritative and first-capture-wins on the device (the earliest capture of a lesson is kept);
  rejections are surfaced only implicitly (a failed send is retained, not reported per-item).]
- *(mark ambiguities)* [NEEDS CLARIFICATION: downloadable-content scope and per-item/total size limits —
  lesson/media download was descoped from the build; only offline completion capture shipped.]
- *(mark ambiguities)* [NEEDS CLARIFICATION: device-alert (push) provider per platform — push, alert
  preferences, and the assessment surface from the source prompt are documented follow-ups, not built.]

## Key entities (plain-language business concepts)

- **Pending completion:** a lesson completion captured on the device, identified by its course and lesson,
  with the moment it was captured. Awaits sync; deduped to one per course-and-lesson.
- **Offline queue:** the ordered set of pending completions held on the device, persisted across restarts;
  it is a derived, reconcilable cache — never the source of truth for completion authority.
- **Sync outcome:** the result of replaying the queue — how many completions were accepted and which remain
  to retry; an already-recorded completion counts as accepted (no effect).

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** A signed-in learner reaches a course's lessons from the home surface in 2 taps or fewer.
- **SC-002:** Re-syncing a batch of captured completions, including ones already on record, results in
  exactly 0 duplicate completions and 0 lost prior completions.
- **SC-003:** Marking the same lesson complete more than once results in exactly 1 completion.
- **SC-004:** When one completion in a batch fails to send, 100% of the other completions still sync and the
  failed one is retained for a later attempt.
- **SC-005:** A completion captured offline is still present and shown as pending after an app restart in
  100% of cases.
- **SC-006:** A captured completion is reflected in the learner's authoritative record within one
  successful sync after connectivity returns; a second sync afterwards changes nothing.
- **SC-007:** 0 instances of a learner seeing another learner's content/progress or any data from another
  organization on mobile.

## Assumptions

- Assumes feature 005 (frontend foundation) is delivered (the bare React Native app shell, navigation, and
  typed client scaffold).
- Assumes feature 004 (design system) is delivered (`@repo/ui-native` + `@repo/design-tokens` native
  components, tokens, and accessibility primitives the mobile screens consume).
- Assumes feature 016 (progress tracking) is delivered (the authoritative completion record and the
  idempotent, offline-safe completion endpoint that captured activity is replayed into).
- Assumes features 011/012 (courses, lessons & content), 015 (enrollment & access), and 020 (certificates)
  are delivered and expose the data the mobile surfaces present.
- **Built scope vs. source vision:** this feature shipped a pure, tested **offline progress
  capture-and-sync core** plus Home / Course / Certificates screens with offline mark-complete. The
  broader source prompt's lesson/media **download**, **device push (FCM/APNs)**, **alert preferences**,
  **assessment taking**, **secure-store token persistence/sign-out clear**, and **min-supported-client
  gating** are documented follow-ups and are NOT part of the built scope.
- The mobile client adds no new server-side learning rules and no new backend domain module; it relies on
  feature 016 for all completion authority. (inferred from implementation — no API change was made.)

**Implements** UX-M, OFF; **satisfies** Articles XVI, XIX (and II/III/VIII for the offline-sync core).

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
