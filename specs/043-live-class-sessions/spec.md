# Feature Specification: Live Class Sessions

**Feature ID:** `043-live-class-sessions`
**Status:** Draft
**Inputs:** `speckit-prompts/043-live-class-sessions/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let an instructor schedule a synchronous live class on a course, run it through a video-conferencing
provider, and give enrolled learners a one-click way to join at the right time — with attendance
captured automatically, a recording made available afterwards, the session shown on each learner's
calendar, and join reminders sent ahead of time — so that real-time teaching becomes a first-class
part of a course instead of something coordinated out-of-band.

> **Context (why this slice exists):** the platform has no synchronous-teaching capability today —
> there is no live, meeting, conferencing, or webinar concept anywhere in the system. The calendar
> (feature 023) aggregates only assessment due dates and explicitly surfaces no class events;
> integrations (feature 028) hides external systems behind ports + a signed-webhook inbound pattern
> but covers no conferencing provider; notifications-wiring (feature 033) delivers due-date reminders
> from the outbox but knows nothing of live sessions. This slice adds the live-session concept and
> closes those gaps: a new course-scoped event type that surfaces on the 023 calendar, a
> conferencing-provider adapter behind a port reusing the 028 adapter+webhook pattern, and join
> reminders raised through the 033 reminder/notification pathway. Access to join is governed by the
> same "who is enrolled" rule as the rest of the course (feature 015), and a session always belongs
> to one course (feature 011).

## Clarifications

### Session 2026-06-20

- Q: Which conferencing provider(s) are supported at launch, and may more than one be configured per organization at once? → A: **One configured active provider per organization, selected from an org-level setting, with a single hosted provider as the shipped default adapter** — the boundary stays a single replaceable port so additional providers (including a self-hosted option) are later adapters; concurrent multi-provider per org is out of scope this slice (one active provider keeps join/host coordinates, attendance signals, and recordings unambiguously attributable).
- Q: How early before start does the join window open, and how long after the scheduled end does it stay joinable? → A: **Opens 15 minutes before the scheduled start and stays joinable until 30 minutes after the scheduled end (start + expected duration)**, both org-configurable with those defaults (a short pre-open lets learners arrive early without exposing the room indefinitely; the post-end grace covers sessions that run long).
- Q: Is session recording on by default, opt-in per session, or org-policy governed — and how is participant recording consent handled? → A: **Org-level recording policy (default OFF) sets the baseline; the instructor may enable recording per session only within what the policy permits; when recording is enabled, participants are shown a clear in-session recording notice and recording consent is captured through the feature 009 consent ledger before recordings are made accessible** — fail-closed for minors: a recording is not made accessible to or of a participant lacking the required recording consent (privacy/minors default to the protective choice).
- Q: What are the default join-reminder lead time(s) for live sessions? → A: **A single join reminder 15 minutes before the scheduled start** (org-configurable), raised through the existing 033 reminder/notification pathway; this is start-proximate by design (unlike the 24h+1h deadline reminders) because a live class is a fixed-clock event a learner joins immediately, not a deadline to plan work around.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to schedule a live class on my course at a chosen date and
  time, so that my enrolled learners have a single place and link to join the session live.
  - Acceptance (Given/When/Then):
    - **Given** I teach a course, **When** I schedule a live session with a title, start time, and
      expected duration, **Then** a meeting is created with the conferencing provider and the session
      gets a join entry point that only my course's enrolled learners and I can use.
    - **Given** a scheduled session, **When** an enrolled learner opens it at or near the start time,
      **Then** they reach the live meeting through a join entry point scoped to them, and a learner
      not enrolled in the course cannot reach it.
    - **Given** I view a session before its start time, **When** the start time is still in the future,
      **Then** the join entry point is shown as not-yet-open and indicates when it opens.

- **P2:** As a learner, I want the live class to appear on my calendar and to be reminded before it
  starts, so that I do not miss it.
  - Acceptance (Given/When/Then):
    - **Given** I am enrolled in a course with an upcoming live session, **When** I open my calendar,
      **Then** I see the session as a dated entry in my own timezone, labelled with the session and
      its course, alongside my other deadlines.
    - **Given** an upcoming live session I can attend, **When** the reminder lead time before its start
      is reached, **Then** I receive a join reminder, and I receive it at most once per session per
      lead time even if reminder processing runs more than once.

- **P3:** As an instructor, I want attendance captured automatically and a recording made available
  after the class, so that I can see who attended and absentees can catch up without manual roll-call.
  - Acceptance (Given/When/Then):
    - **Given** a session is running, **When** a participant joins and later leaves, **Then** their
      presence is recorded with join and leave times and a total attended duration, attributed to the
      right person, without the instructor taking attendance by hand.
    - **Given** a session has ended and a recording exists, **When** the recording becomes available
      from the provider, **Then** an enrolled learner can access the recording for that session, and a
      non-enrolled person cannot.

- **P3:** As an instructor, I want to reschedule or cancel a live session, so that changes of plan
  reach learners without confusion.
  - Acceptance (Given/When/Then):
    - **Given** an upcoming session, **When** I move it to a new time, **Then** its calendar entry and
      pending reminders reflect the new time, no reminder fires for the old time, and learners are
      told it moved.
    - **Given** an upcoming session, **When** I cancel it, **Then** it no longer appears as joinable or
      on the calendar as upcoming, no further reminders fire, and learners are told it was cancelled.

## Functional requirements

- **FR-001:** The system MUST let an authorized instructor of a course schedule a live session on that
  course with at least a title, a start moment, and an expected duration, stored as an absolute moment
  in time.
- **FR-002:** The system MUST create a corresponding meeting with the configured video-conferencing
  provider when a session is scheduled, obtaining the provider's join coordinates and host coordinates,
  and MUST keep working in a degraded-but-recoverable way if the provider is momentarily unavailable
  (the session is recorded as pending-provider rather than lost).
- **FR-003:** The video-conferencing provider MUST be reached behind a single replaceable boundary so
  the rest of the platform never couples to one specific conferencing service, and a different provider
  can be substituted without changing session behavior. Each organization MUST have exactly one active
  conferencing provider, chosen via an org-level setting, with a single hosted provider shipped as the
  default adapter; additional providers (including a self-hosted option) are added as further adapters
  behind the same port. Configuring more than one active provider per organization simultaneously is out
  of scope for this slice.
- **FR-004:** The system MUST grant a learner a join entry point to a session only when that learner is
  enrolled in the session's course (and not blocked from access), and MUST grant host access only to an
  authorized instructor of that course; everyone else MUST be refused.
- **FR-005:** The system MUST present a session's join entry point as available only within an
  open-to-join window around its scheduled time, showing a not-yet-open state before it opens and a
  closed/ended state afterwards. The window MUST open **15 minutes before the scheduled start** and stay
  joinable until **30 minutes after the scheduled end** (start plus expected duration); both bounds are
  org-configurable with those defaults.
- **FR-006:** The system MUST capture attendance automatically for each participant — recording who
  joined, when they joined, when they left, and their total attended duration — without requiring manual
  roll-call, and MUST attribute each attendance record to the correct person.
- **FR-007:** The system MUST ingest the provider's authentic, non-stale, non-duplicate signals about
  participants joining/leaving and recordings becoming ready, acting on each such signal at most once,
  and MUST reject any signal whose authenticity cannot be proven.
- **FR-008:** The system MUST make a session's recording accessible after the session once the provider
  reports it ready, scoped to the same people who could join (enrolled learners and the instructor), and
  MUST clearly indicate when no recording is available. Whether a session is recorded MUST be governed by
  an **organization-level recording policy that defaults to OFF**; an authorized instructor MAY enable
  recording per session only within what that policy permits. When recording is enabled, participants
  MUST be shown a clear in-session recording notice and their recording consent MUST be captured through
  the consent ledger (feature 009); the system MUST fail closed for consent — a recording MUST NOT be
  made accessible to, or capture, a participant who lacks the required recording consent, and minors MUST
  default to the protective (non-recorded) choice absent the required consent.
- **FR-009:** The system MUST surface each upcoming live session on the calendars of the course's
  enrolled learners (and the instructor) as a dated entry rendered in the viewer's own timezone, labelled
  with the session title and its course, appearing alongside existing calendar items.
- **FR-010:** The system MUST send a join reminder ahead of each session's start to people who can
  attend it, on their chosen channels and honoring their preferences, delivering at most one reminder per
  person per session per lead time even if reminder processing runs more than once.
- **FR-011:** The system MUST let an authorized instructor reschedule a session to a new moment, after
  which the calendar entry and any pending reminders reflect the new time, no reminder fires for the old
  time, no past-dated reminder is sent, and the change is communicated to affected learners.
- **FR-012:** The system MUST let an authorized instructor cancel a session, after which it is no longer
  joinable, no longer shown as upcoming on calendars, generates no further reminders, and its
  cancellation is communicated to affected learners.
- **FR-013:** The system MUST keep every session, its meeting coordinates, attendance records, and
  recording references isolated to a single organization, with no cross-organization access, and MUST NOT
  expose host/provider secrets or another person's attendance to a learner.
- **FR-014:** The system MUST record sensitive session actions (scheduling, rescheduling, cancellation,
  recording availability, and rejected/replayed provider signals) durably for accountability, without
  exposing provider secrets or unnecessary personal data.
- **FR-015:** The system MUST let an authorized instructor see the attendance roll for a completed
  session (who attended and for how long); a learner MUST only ever see their own attendance, never
  another participant's.

## Key entities (plain-language business concepts)

- **Live Session:** a scheduled synchronous class belonging to exactly one course within one
  organization; has a title, an optional description, a start moment (absolute), an expected duration, a
  lifecycle state (scheduled, live, ended, cancelled), and references to its provider meeting and (later)
  its recording.
- **Meeting (provider link):** the conferencing-provider artifact a session maps to — its learner-facing
  join coordinates, its host coordinates, and a provider-side identifier used to correlate the provider's
  signals back to the session. The host/provider coordinates are never shown to learners.
- **Attendance Record:** one participant's presence in one session — the person, join time, leave time(s),
  and total attended duration — derived from the provider's participant signals, scoped to one
  organization and attributed to one person.
- **Recording:** the post-session playback reference for a session, produced only when the org recording
  policy and per-session instructor choice permit it, made available once the provider reports it ready,
  accessible to the same audience that could join and only to participants whose required recording
  consent is present; may be absent.
- **Join Reminder (derived):** a future-dated trigger derived from a session's start that, when it fires,
  raises a join-reminder notification to people who can attend — reusing the platform's existing reminder
  and notification pathway rather than a bespoke one.
- **Provider Signal (inbound):** an authentic, freshness-checked, de-duplicated message from the
  conferencing provider reporting a participant join/leave or a recording becoming ready, acted on at
  most once.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can schedule a live class on a course and obtain a working join entry point
  in 3 steps or fewer, and an enrolled learner can reach the live meeting from the session in 1 action
  once the join window is open.
- **SC-002:** A join entry point is reachable by enrolled learners and the instructor in 100% of cases
  and by non-enrolled people in 0% of cases, across the full test suite.
- **SC-003:** Attendance is captured automatically for 100% of participants whose join/leave the provider
  reports, with each record attributed to the correct person and no manual roll-call required.
- **SC-004:** A join reminder reaches an attendee within its intended lead time in at least 95% of cases
  and never fires twice for the same person, session, and lead time.
- **SC-005:** For an instructor and a learner whose timezones differ by 12 hours viewing the same session,
  the displayed local day and time is correct for each of them in 100% of cases, and the session appears
  on the calendars of enrolled learners only — 0% of unenrolled people see it.
- **SC-006:** Rescheduling a session updates its calendar time and pending reminder in 100% of cases with
  0 reminders fired for the old time; cancelling a session removes it from upcoming views and fires 0
  further reminders.
- **SC-007:** A session's recording is accessible to enrolled learners and the instructor once available
  and to non-enrolled people in 0% of cases; a learner can view another participant's attendance in 0% of
  cases.
- **SC-008:** No session, meeting coordinate, attendance record, or recording is ever accessible to
  another organization (0 cross-organization reads in testing).

## Assumptions

- Assumes feature 011 (courses) is delivered (a session always belongs to exactly one course, owned by an
  instructor of that course).
- Assumes feature 015 (enrollment & access) is delivered (the authoritative "who is enrolled in this
  course" rule that governs who may join a session and access its recording).
- Assumes feature 023 (calendar & scheduling) is delivered and is extended here: today it aggregates only
  assessment due dates and surfaces no class events, so this slice adds a live-session calendar item type
  it can render in the viewer's timezone alongside existing items.
- Assumes features 021 + 033 (notifications and their wiring) are delivered (the reminder scheduling and
  notification delivery pathway this slice raises join reminders through; reminder lead times reuse the
  existing reminder mechanism rather than a bespoke one). The default join-reminder lead time for live
  sessions is **a single reminder 15 minutes before the scheduled start** (org-configurable), reflecting
  that a live class is a fixed-clock event joined immediately rather than a deadline planned around (so it
  intentionally differs from the 24h+1h deadline-reminder defaults).
- Assumes feature 028 (integrations & webhooks) is delivered and its patterns are reused: the
  provider is reached behind a replaceable port (as DigiLocker/CRS and outbound-HTTP are today), and the
  provider's inbound participant/recording signals are accepted only when authentic, fresh, and
  de-duplicated, exactly like approved inbound webhooks.
- Assumes feature 007 (i18n) and feature 009 (consent) are delivered (locale/timezone for calendar and
  reminder rendering; consent handling where participants are recorded).
- Default (tech-agnostic): a session stores its start as an absolute moment; the provider boundary is a
  single port so the specific conferencing service is a `plan.md` adapter choice and intentionally not
  fixed here; attendance is derived from provider signals rather than self-reported.

**Implements** LIVE (extends 011, 015, 023, 028, 033); **satisfies** Articles IV, V, VI, VII, X, XIII,
XV.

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
