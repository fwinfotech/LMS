# Research: Progress Tracking

**Feature ID:** `016-progress-tracking`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately narrowed the source prompt's scope.

## Decisions

### D1 — Progress is computed on read, not stored
Course progress is derived from two counts (the learner's completions in the course, and the course's
published-lesson count). **Chosen:** compute on read in `ProgressService.computeFor`. **Alternative:** a
persisted `CourseProgress` aggregate with a stored percentage and a course-completed moment.
**Why:** computing on read keeps progress always-consistent with the current countable set (FR-008/009)
with no recompute job or cache-invalidation surface; the read cost is two indexed counts, within the
p95 budget. The persisted aggregate can be added later if read volume demands a cache (Art. VIII).

### D2 — At-most-once via a DB unique index + swallowed P2002
**Chosen:** `@@unique(tenantId, learnerId, lessonId)`; the repository attempts a `create` and treats a
P2002 unique-violation as an idempotent no-op (no duplicate row, no duplicate `LessonCompleted` event).
**Alternative:** an explicit "load then insert if absent" check. **Why:** the unique index is the
race-safe source of truth — a check-then-insert has a TOCTOU window under concurrent/offline replays;
the create-and-swallow pattern is single-round-trip and correct under contention. This is also what
makes offline replay safe (FR-013) without a separate ingestion path.

### D3 — Completion condition is "learner marks complete"
**Chosen:** any completion the learner records against a published lesson counts. **Alternative:**
per-content-type rules (text-done, video ≥ 90% watched, file opened) flagged `[NEEDS CLARIFICATION]` in
the prompt. **Why:** no watch-tracking infrastructure exists in 012; "marked complete" is the minimal
correct condition and unblocks the completion signal certificates depend on. Per-type thresholds are a
documented follow-up. (inferred)

### D4 — `LessonCompleted` event, no `CourseCompleted` event
**Chosen:** emit `LessonCompleted` via the 003 outbox on first record; downstream completion gating
reads the computed `percentage == 100` via `computeFor`. **Alternative:** also emit `CourseCompleted`
with a course-completed moment. **Why:** the certificate gate (020) needs only the boolean signal, which
`computeFor` provides authoritatively; emitting an event with no consumer adds outbox surface for no
benefit. A `CourseCompleted` event can be added when a consumer (e.g. notifications) needs it. (inferred)

### D5 — Reuse the `complete` endpoint for offline replay; no batch endpoint
**Chosen:** the mobile/offline client (032) calls the idempotent per-completion endpoint on replay.
**Alternative:** a dedicated offline-batch ingestion endpoint with its own dedup. **Why:** the
per-completion idempotency (D2) already gives no-loss/no-duplication on replay, so a batch endpoint
would duplicate that logic; 032 dedupes locally by `courseId:lessonId` and replays each. (inferred)

### D6 — `CompletionAdapter` fills 012's `CompletionPort`
**Chosen:** this feature owns the real implementation of 012's `CompletionPort` and the module rebinds
012's `COMPLETION_PORT` to it, so lesson prerequisite gating uses real completions instead of the
`NoCompletions` default. **Alternative:** 012 reaches into the progress module directly. **Why:** keeps
the dependency inverted (012 depends on a port; 016 supplies the adapter), per Art. XII.

### D7 — No extra consent gate
**Chosen:** rely on the access established by 015; completions are access-controlled but not net-new PII
capture. **Why:** consistent with the source plan — no additional consent gate beyond 015.

## Open follow-ups (carried, not blocking)
- Per-content-type completion rules and a video watch-threshold (D3).
- A persisted progress aggregate + derived TTL'd cache if read volume grows (D1, Art. VIII).
- A `CourseCompleted` event + cross-course overview / resume-point / instructor-view endpoints if a
  consumer needs them (D4, D5).
