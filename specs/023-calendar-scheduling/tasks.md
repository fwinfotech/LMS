# Tasks: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling` · plan: `specs/023-calendar-scheduling/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Build in layer order.
> Tasks reflect what was ACTUALLY built (a read-model aggregation slice). Specified-but-deferred work is
> listed under "Deferred (specified, not built)" so the scope reduction is traceable.

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/calendar` and consolidate the slice into
  `calendar.module.ts` (service + controller + module). CAL

## Phase 2 — Schema & data model
- [x] T010 [schema] No new models — confirm the calendar reads the existing `Assessment` table
  (`tenantId`, `courseId`, `dueAt`, `published`, `deletedAt`) and relies on `@@index([tenantId, courseId])`.
  CAL
- [x] T011 [test] Tenant/scoping coverage proven via the integration test rather than a schema migration
  (no owned table to constrain). CAL

## Phase 3 — Domain (pure)
- [x] T020 [domain] Define the `CalendarEvent` DTO shape (`id`, `type: 'assessment_due'`, `title`,
  `dueAt` ISO-UTC, `courseId`) and the `icsStamp` ICS serialization helper (CRLF lines, summary
  sanitization stripping `\r\n,;`). CAL
- [x] T021 [test] ICS output asserted to contain `BEGIN:VEVENT` (covered in the integration test). CAL

## Phase 4 — Application (use cases)
- [x] T030 [app] `CalendarService.upcoming(actor)` — resolve enrolled course IDs via
  `EnrollmentsService.listMine`, filter assessments by `tenantId` + `courseId IN`, `published: true`,
  `dueAt != null`, `deletedAt: null`; map to `CalendarEvent[]`; sort earliest-first. CAL
- [x] T031 [app] `CalendarService.ics(actor)` — render `upcoming()` as a VCALENDAR/VEVENT iCalendar feed. CAL
- [x] T032 [test] Integration test: unenrolled learner sees 0 items; after enroll sees the assessment;
  cross-tenant rows excluded; ICS contains an event. (`calendar.invariant.test.ts`) CAL

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Direct Prisma read via `getClient('primary')` inside the service (no extracted repo
  port for this read-only slice). CAL
- [x] T041 [test] Covered by the Postgres-backed integration test (skipped when `!hasTestDb`). CAL

## Phase 6 — Presentation
- [x] T050 [api] `CalendarController` under `@Controller({ path: 'calendar', version: '1' })`, guarded by
  `JwtAuthGuard`; `GET /v1/calendar` (upcoming) and `GET /v1/calendar/ics` (`text/calendar` header);
  `@CurrentUser()` supplies the `Principal`. `@ApiTags('calendar')` for OpenAPI. CAL
- [x] T051 [test] Auth/scoping enforced through the guard + service-level tenant filter; verified in the
  integration test. CAL

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `CalendarModule` imports `AuthModule` + `EnrollmentsModule`; exports `CalendarService`;
  registered in the API app. CAL

## Deferred (specified in plan, NOT built — tracked for follow-up)
- [ ] T070 [schema] `CalendarItem` projection table + `ReminderSchedule` + `ReminderDelivery` dedup
  ledger (UNIQUE person×source×lead-time) + `FeedToken` (rotatable). CAL
- [ ] T071 [infra] Outbox consumer projecting source events (assessment due-date created/changed/removed,
  `LearnerEnrolled`, course events) into the read model (single subscriber owner, Art. XIV). CAL
- [ ] T072 [worker] BullMQ delayed per-reminder jobs + `@nestjs/schedule` sweep with `FOR UPDATE SKIP
  LOCKED`; dispatch fans out to 021 notifications via its outbox channel; stale-date cancellation. CAL
- [ ] T073 [api] `GET /v1/calendar/items/:id`, `GET/PUT /v1/calendar/reminders/preferences`,
  `POST /v1/calendar/feed/reset`, `GET /v1/calendar/feed/:token.ics` (token-gated, non-enumerable,
  rate-limited); range + course-filter pagination on items. CAL
- [ ] T074 [web] `apps/web` calendar screen (month grid + upcoming list, course filter, detail drawer,
  reminder toggle, subscribe/reset feed link) via TanStack Query + `@repo/ui-web` + i18n. CAL
- [ ] T075 [test] Async idempotency/dedup, stale-date cancellation, missed-tick, ICS unit, token-reset
  tests for the above. CAL

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **Tenant isolation:** the calendar read filters every query by `actor.tenantId`; a learner
  never sees another organization's items. (`calendar.invariant.test.ts`)
- [x] INV-2 **Enrollment scoping:** only assessments from the learner's enrolled courses are surfaced;
  unenrolled courses yield zero entries.
- [x] INV-3 **Visibility:** unpublished, due-date-less, and soft-deleted assessments never appear on the
  calendar or in the feed.
- [ ] INV-4 (deferred) **Reminder dedup:** at most one reminder per person×item×lead-time — depends on the
  unbuilt `ReminderDelivery` ledger.
