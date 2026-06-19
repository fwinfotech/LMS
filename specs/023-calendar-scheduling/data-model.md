# Data Model: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`

> This feature owns **no tables**. The calendar is a *live read model* (derived, rebuildable) projected at
> query time from the existing `Assessment` table (feature 017) scoped by the caller's enrollments
> (feature 015). The plan's `CalendarItem` / `ReminderSchedule` / `ReminderDelivery` / `FeedToken`
> persistence was specified but NOT built in this slice (see gaps).

## Read-model projection (in-memory DTO)

### CalendarEvent
The shape returned by the read API and serialized into the ICS feed.

| Field | Type | Notes |
|---|---|---|
| `id` | string | the source assessment id |
| `type` | `'assessment_due'` | only deadline type surfaced in this slice (inferred: enum is single-valued) |
| `title` | string | the assessment title |
| `dueAt` | string (ISO-8601, UTC `Z`) | the assessment's `dueAt` instant; rendered in the viewer's tz by the client |
| `courseId` | string | the originating course |

## Source entity (read-only, owned by 017)

### Assessment (Prisma — `assessment` table)
Only the fields the calendar reads:

```prisma
model Assessment {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  courseId  String    @map("course_id") @db.Uuid
  title     String
  dueAt     DateTime? @map("due_at") // UTC instant; rendered in the learner's tz (007)
  published Boolean   @default(false)
  deletedAt DateTime? @map("deleted_at")
  @@index([tenantId, courseId])
  @@map("assessment")
}
```

## Query

`upcoming(actor)`:
1. `courseIds = EnrollmentsService.listMine(actor).map(e => e.courseId)`; if empty → `[]`.
2. `assessment.findMany` where `tenantId = actor.tenantId`, `courseId IN courseIds`, `published = true`,
   `dueAt != null`, `deletedAt = null`.
3. map to `CalendarEvent`, sort by `dueAt` ascending (earliest-first).

`ics(actor)`: render `upcoming()` as a `BEGIN:VCALENDAR` … `END:VCALENDAR` document — one `VEVENT` per
event with `UID:{id}@lumen`, `DTSTART:{icsStamp(dueAt)}` (`YYYYMMDDTHHMMSSZ`), and a sanitized `SUMMARY`
(strips `\r\n,;`). Lines joined with CRLF.

## Invariants

- **Tenant isolation (Art. IV):** every query filters by `actor.tenantId`; no cross-tenant read path.
- **Enrollment scoping:** only assessments in the actor's enrolled courses appear.
- **Visibility:** `published = true`, `dueAt != null`, `deletedAt = null` — unpublished, undated, and
  soft-deleted assessments are excluded.
- **UTC store / tz render (Art. XV):** `dueAt` is a UTC instant; serialized as ISO `Z`; the viewer's
  timezone is applied at render time (client).
- **Derived & rebuildable:** the calendar holds no authoritative state; it always reflects the current
  assessment + enrollment rows.

## Indexes relied upon

- `Assessment @@index([tenantId, courseId])` — supports the tenant + `courseId IN` filter.

## Domain events

- **Consumes (currently none):** this slice reads live; it does not subscribe to outbox events.
  *(Specified-but-not-built: consuming assessment due-date created/changed/removed, `LearnerEnrolled`,
  and course-event outbox events to maintain a projection table and reminder schedule.)*
- **Emits:** none.

## Deferred persistence (specified, not built)

`CalendarItem` (projection), `ReminderSchedule`, `ReminderDelivery` (UNIQUE person×source×lead-time dedup
ledger), `FeedToken` (per-person opaque hash, rotatable) — none exist; no migrations were added.
