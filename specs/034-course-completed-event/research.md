# Research: Course Completion Event (Single Source of Truth)

**Feature ID:** `034-course-completed-event`

Brief record of the key decisions made building the slice, and the alternatives weighed. This slice adds
exactly what 016 deliberately deferred (see 016's research D4): a persisted course-completed latch and a
single `CourseCompleted` event.

## Decisions

### D1 — A persisted `CourseCompletion` latch, not a derived "is 100% now" check
**Chosen:** persist a `CourseCompletion` row (`tenantId, learnerId, courseId, completedAt`) the first time
progress reaches 100%. **Alternative:** keep completion fully derived (016's `computeFor` returning
`percentage === 100`). **Why:** the Clarifications fix completion as a **one-time latch** — once a learner
completes, later content changes must not un-complete them, yet the on-read percentage *may* drop below
100. A purely derived check cannot express "was complete, now has new outstanding lessons but stays
complete." The persisted fact (with its immutable moment) is the authoritative answer; the live percentage
remains a display value. This is the gap 016/020/024 left open (FR-002, FR-005).

### D2 — At-most-once latch via a DB unique index + swallowed P2002 (mirror 016's `record`)
**Chosen:** `@@unique(tenantId, learnerId, courseId)`; the repository attempts a `create` and treats a
P2002 unique-violation as an idempotent no-op — no second row and, crucially, **no second
`CourseCompleted` event**. **Alternative:** load-then-insert-if-absent in the service. **Why:** the unique
index is the race-safe source of truth; a check-then-insert has a TOCTOU window under concurrent final
completions (e.g. two offline replays of the last lesson arriving together). The create-and-swallow
pattern is single-round-trip and is exactly what 016 already proved for `LessonCompletion`
(016 research D2). This guarantees SC-001 (exactly one event per learner+course).

### D3 — Emit `CourseCompleted` in the SAME transaction as the latch insert (transactional outbox)
**Chosen:** inside one Prisma tx, `create` the `CourseCompletion` row and `appendToOutbox` the
`CourseCompleted` envelope; both commit or neither does. **Alternative:** insert the latch, then emit the
event after commit. **Why:** Art. XIV requires state changes to publish via the transactional outbox so a
crash between insert and emit can never leave a latched-but-silent completion (or an event with no fact).
Co-locating them in the tx also means the same P2002 that suppresses a duplicate row suppresses the
duplicate event for free (D2). Payload `{ learnerId, courseId, completedAt }`, `tenantId` on the envelope
(no PII).

### D4 — A single `CourseCompleted` subscriber in the worker fans out to 020/024/021
**Chosen:** the worker registers exactly one owner for `CourseCompleted` on the `InMemoryEventBus` the
`OutboxDispatcher` drives; that handler issues the certificate (020), awards the badge/points (024), and
sends the completion notification (021/033). **Alternative:** let each of 020/024/021 register its own
subscriber for the event. **Why:** Art. XIV mandates a **single subscriber owner per event** — the
`InMemoryEventBus.register` throws on a second owner by design. One owning handler that calls the three
services keeps that rule intact and keeps fan-out ordering explicit. The producer (progress) never calls
those features directly (FR-003, FR-006).

### D5 — Effectively-once handling via `runOnce(messageId = outboxRowId, handler = 'course-completed')`
**Chosen:** wrap the subscriber body in 003's `runOnce`, keyed on the outbox row id, so a redelivered or
retried event short-circuits with `ran: false`. **Alternative:** rely solely on each downstream's own
idempotency. **Why:** belt-and-suspenders for SC-001/FR-004 — `runOnce` gives one clean "process this
event once" boundary, and *additionally* each effect is idempotent on its own key (certificate is unique
per `(tenant, course, learner)`; gamification award is unique per `(learner, sourceType, sourceId)` with
`sourceId = courseId`). So even a redelivery that slips past `runOnce` (e.g. the dedup row rolled back on a
partial failure) cannot double-issue. (inferred)

### D6 — Certificate issuance is *driven by* the event but still *verifies* completion
**Chosen:** the subscriber calls `CertificatesService.issue` for the learner+course; `issue` keeps its
existing `computeFor` / completion-fact guard (`p.total === 0 || p.percentage < 100 → CertificateNotEarned`).
With the latch present we add an overload/path so issuance trusts the latch fact when the live percentage
has since dropped below 100 (the one-time-latch case). **Alternative:** strip the guard and trust the
event payload alone. **Why:** "a certificate cannot be issued before completion criteria are met" is a
sacrosanct Art. II GATE invariant covered by `test:invariants:gate`; the event *drives* issuance
(SC-002) but the domain guard stays as defense in depth, now reading the durable fact rather than the
volatile percentage so a later content change does not retro-block a deserved certificate (FR-005, SC-003).

### D7 — Latch survives countable-set changes; the percentage is decoupled from the fact
**Chosen:** never delete or recompute the `CourseCompletion` row when lessons are added/removed; only
016's on-read `total`/`percentage` track the current set. **Alternative:** re-evaluate the latch when the
lesson set changes. **Why:** FR-005 and the Clarifications make completion permanent — re-evaluation is
exactly the drift this slice removes, and re-firing `CourseCompleted` would re-issue certificates/badges.
The fact answers "completed?"; the percentage answers "how much of the *current* set is done?" (P2, P3).

### D8 — No backfill of historical 100%-but-unlatched learners
**Chosen:** establish the latch going forward — the next `LessonCompleted` recording that finds
`percentage === 100` latches; pre-existing 100% learners latch on their next interaction or remain
fact-less until then. **Alternative:** a migration job that scans all learners at 100% and synthesizes
latches + events. **Why:** 016 only computed on read, so there is no trustworthy historical "completed
moment" to record, and mass-emitting `CourseCompleted` for historical learners would flood
certificate/badge issuance. Documented as a follow-up if a one-off backfill is later required. (inferred)

### D9 — No extra consent gate; no new PII
**Chosen:** the latch stores only ids + a timestamp already derivable from 016's completions; the event
carries no PII. **Why:** consistent with 016 (research D7) — completion is access-controlled but not
net-new personal-data capture, so no additional consent gate beyond what 015/016 established.

## Open follow-ups (carried, not blocking)
- A learner re-completion cycle (re-open on major content change) if the product later wants it (D1, D7).
- A one-off backfill of historical 100% learners into latches, if a launch requires retroactive
  certificates/badges (D8).
- A paginated "my completed courses" collection route for a learner dashboard (deferred in plan).
- Per-content-type / watch-threshold completion criteria — still inherited-open from 016 (D2 there).
