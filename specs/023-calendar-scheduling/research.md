# Research: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`

> Key decisions for the delivered slice and the alternatives weighed. Grounded in the implementation
> (`apps/api/src/modules/calendar/calendar.module.ts`) and the input plan.

## Decision 1 — Live aggregation read model vs. outbox-projected table
**Chosen:** project `CalendarEvent`s at query time directly from the `Assessment` table, filtered by the
caller's enrollments. **Alternatives:** the plan's `CalendarItem` projection table maintained by an outbox
consumer. **Why:** the live query is a single indexed `findMany` (`@@index([tenantId, courseId])`) over a
bounded per-learner set, so it ships the P1 viewing MVP without taking on the 003 event-bus dependency, a
migration, and consumer/lag concerns. The calendar is inherently derived and rebuildable, so there is no
correctness loss — it always reflects current source rows.

## Decision 2 — Session-authenticated feed vs. rotatable token feed
**Chosen:** serve the ICS feed behind `JwtAuthGuard` at `GET /v1/calendar/ics`. **Alternatives:** the
plan's per-person opaque, non-enumerable, resettable `FeedToken` at `/v1/calendar/feed/:token.ics`.
**Why:** existing auth already gates the feed correctly (no data leaks; FR-011/SC-005 satisfied) and
avoids a token table + reset endpoint + rate-limit surface. Token rotation is the P3 polish; deferring it
does not weaken access control. Trade-off: external calendar apps that can't carry the session can't yet
subscribe headlessly — accepted for this slice.

## Decision 3 — Single source type (`assessment_due`) vs. multi-source aggregation
**Chosen:** surface only assessment due-dates. **Alternatives:** also enrollment/course events and live
sessions (open clarification in the spec). **Why:** assessment due-dates are the primary, highest-value
deadline source (FR-001) and the spec left other item types as a [NEEDS CLARIFICATION]. The
`CalendarEvent.type` field is modeled as an enum so additional types can be added without a contract break.

## Decision 4 — Defer the reminder pipeline (P2)
**Chosen:** ship the P1 calendar (and P3 feed) without reminders. **Alternatives:** build BullMQ delayed
jobs + `SKIP LOCKED` sweep + `ReminderDelivery` dedup ledger + 021 fan-out + stale-date cancellation.
**Why:** P1 is the independently-shippable MVP; reminders are an additive async layer that introduces DLQ,
scheduler, and dedup surface best added once the viewing slice is in use. Recorded in plan Complexity
Tracking and tasks "Deferred".

## Decision 5 — Direct Prisma in the service vs. extracted repository port
**Chosen:** `getClient('primary')` inside `CalendarService`. **Alternatives:** a `CalendarRepository`
port + Prisma adapter (strict hexagonal). **Why:** two read-only methods over one table; a port adds
indirection without a testability gain (the integration test runs against real Postgres anyway). Inherited
cross-cutting purity still holds — there are no domain rules to leak.

## Decision 6 — Hand-rolled ICS serialization vs. a library
**Chosen:** a small local helper (`icsStamp`, CRLF-joined VCALENDAR/VEVENT, summary sanitization stripping
`\r\n,;`). **Why:** the feed shape is minimal (UID/DTSTART/SUMMARY) and a dependency would be overkill;
sanitization prevents line-injection in `SUMMARY`. Trade-off: not a full RFC 5545 implementation (no
VALARM, RRULE, timezone components) — acceptable for the deadline-listing use case.
