# Research: Gamification

**Feature ID:** `024-gamification`

Brief record of the key decisions that shaped the shipped slice and the alternatives weighed.

## Decisions

### D1 — One idempotent award table vs. a multi-aggregate model
**Decision:** Model recognition as a single `GamificationAward` row per learner per source milestone,
carrying points and an optional badge label.
**Why:** A single row with a `(tenant, learner, source_type, source_id)` unique key captures points,
badges, and the leaderboard with the minimum surface and gives at-most-once awarding for free.
**Alternatives rejected:** The plan's six-model design (`badge_definition`, `achievement_rule`,
`earned_badge`, `streak`, `points_balance`, `standings_entry`) — deferred because it carries
streaks/authorable catalog/standings-config that were out of MVP scope and partly unresolved
([NEEDS CLARIFICATION] in the source prompt).

### D2 — Idempotency via DB unique constraint, not Redis
**Decision:** Enforce at-most-once awarding with the DB unique key; swallow Prisma P2002 as
"already awarded."
**Why:** The unique key is a single, race-safe source of truth. Concurrent inserts for the same source
collapse to exactly one award.
**Alternatives rejected:** Redis dedup keys + award locks — would add a second source of award truth
(an Art. VIII concern) for no additional safety here. Reserved for a future high-volume worker path.

### D3 — Deterministic fixed points map
**Decision:** Hard-code `lesson_completed=10`, `course_completed=50`, `certificate_issued=100` as a pure
function of milestone kind.
**Why:** Guarantees Art. II determinism — identical histories produce identical totals; replay is exact.
**Alternatives rejected:** A configurable per-org points/badge catalog — deferred (FR-013); the source
prompt left badge authoring as [NEEDS CLARIFICATION].

### D4 — Award via exported service, subscriber wiring deferred
**Decision:** Implement and test the `award` use case now and export it; wire the worker outbox
subscriber (over 016/020 milestone events) as a follow-up.
**Why:** Keeps the idempotent award logic testable and ready while the subscriber/queue/DLQ plumbing is
mechanical and can land without changing award semantics.
**Alternatives rejected:** Building the BullMQ queue + outbox subscriber + DLQ before the award logic
existed — inverts the natural build order; the unique-key idempotency already makes the eventual
subscriber safe to retry (Art. VII/XIV).

### D5 — Reads only; no HTTP write path
**Decision:** Expose `GET /v1/gamification/me` and `GET /v1/gamification/leaderboard`; no POST.
**Why:** Awarding is an internal, event-driven reaction, not a client action — so there is no
non-idempotent money-style POST and no `Idempotency-Key` requirement on the API (Art. X).
**Alternatives rejected:** A client-facing "claim" endpoint — contradicts FR-002 (recognition is
automatic, not claimed).

### D6 — Streaks / standings opt-out / per-org enablement deferred
**Decision:** Ship points + badges + an always-on org leaderboard; defer streaks (P2 in the prompt),
standings opt-out, and per-org standings enable/disable.
**Why:** Several of these were open [NEEDS CLARIFICATION] (streak window, periods/scoring, opt-out
semantics); shipping the deterministic core first avoids speculative rework.
**Alternatives rejected:** Implementing timezone-aware streaks and opt-out filters speculatively — risks
rework once the open questions are resolved.

## Open questions (carried from the spec)
- Streak window: strict calendar day vs. grace period (FR-011).
- Standings periods (all-time/monthly/weekly) and scoring basis (FR-012 / leaderboard).
- Whether org admins author or only view badge definitions (FR-013).
- Whether revoked milestones revoke their awards or awards are retained (FR-014).
