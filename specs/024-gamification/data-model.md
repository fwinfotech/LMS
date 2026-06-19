# Data Model: Gamification

**Feature ID:** `024-gamification`

## Entities

### GamificationAward
The single record of recognition: one row per learner per source milestone. Captures the points value
and an optional badge label earned for that milestone.

| Field | Type | Notes |
|---|---|---|
| `id` | UUIDv7 | PK |
| `tenantId` | UUID | organization scope (Art. IV); `@map("tenant_id")` |
| `learnerId` | UUID | recognized learner; `@map("learner_id")` |
| `sourceType` | string | milestone kind: `lesson_completed` \| `course_completed` \| `certificate_issued` |
| `sourceId` | UUID | identity of the triggering milestone; `@map("source_id")` |
| `points` | int | deterministic value from the milestone→points map (default 0) |
| `badge` | string? | optional badge label earned for this milestone |
| `createdAt` | datetime | when earned; `@default(now())`, `@map("created_at")` |

## Value objects / derived concepts

- **SourceType:** the milestone-kind enumeration (`lesson_completed`, `course_completed`,
  `certificate_issued`) — the keys of the points map.
- **Points map (deterministic):** `lesson_completed → 10`, `course_completed → 50`,
  `certificate_issued → 100`. Same kind always yields the same points (Art. II). (inferred values —
  defined in the implementation, not in the source prompt.)
- **Recognition Summary (derived):** `{ points: sum of award points, badges: distinct non-null badge
  labels, awards: count of awards }`, computed per tenant + learner.
- **Leaderboard Entry (derived):** `{ rank, learnerId, points }`, computed by tenant-scoped group-by sum
  ordered by points descending, top 20.

## Invariants

- **At-most-once recognition:** `@@unique(tenantId, learnerId, sourceType, sourceId)` — re-processing the
  same milestone never double-awards points or a duplicate badge. On insert conflict (Prisma P2002) the
  award is treated as already granted and ignored. (Safety invariant, Art. II — INV-1.)
- **No recognition across organizations:** every read (`myStats`, `leaderboard`) filters by `tenantId`;
  a learner never sees or is ranked against another organization's awards. (Safety invariant,
  Art. IV — INV-2.)
- **Determinism:** points are a pure function of `sourceType`; identical histories yield identical totals.

## Domain events

- **Consumes (intended):** `LessonCompleted` / `CourseCompleted` (016), `CertificateIssued` (020) — via
  the outbox, with the award use case as the single subscriber owner (Art. XIV). Subscriber wiring is a
  documented follow-up; the `award` method is exported for it.
- **Emits:** none in this slice. Emitting `BadgeEarned` / `PointsAwarded` outbox events for 021 to
  announce is a planned follow-up. (inferred gap vs. the plan.)

## Prisma model & indexes

```prisma
/// Idempotent gamification award (024). One per (learner, source event); drives points + badges.
model GamificationAward {
  id         String   @id @default(uuid(7)) @db.Uuid
  tenantId   String   @map("tenant_id") @db.Uuid
  learnerId  String   @map("learner_id") @db.Uuid
  sourceType String   @map("source_type") // lesson_completed | certificate_issued | course_completed
  sourceId   String   @map("source_id") @db.Uuid
  points     Int      @default(0)
  badge      String?
  createdAt  DateTime @default(now()) @map("created_at")

  @@unique([tenantId, learnerId, sourceType, sourceId])
  @@index([tenantId, learnerId])
  @@map("gamification_award")
}
```

- **Unique:** `(tenant_id, learner_id, source_type, source_id)` — idempotency / at-most-once.
- **Index:** `(tenant_id, learner_id)` — supports the per-learner summary read.

## Deferred entities (specified, not built)

`BadgeDefinition`, `AchievementRule`, `EarnedBadge`, `Streak` (current/longest/last-day/timezone),
`PointsBalance`, `StandingsEntry` / materialized leaderboard, and per-org standings settings were
described in the plan but are not in the shipped schema. (See spec FR-011…FR-014.)
