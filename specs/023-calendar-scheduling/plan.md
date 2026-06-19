# Implementation Plan: Calendar & Scheduling

**Feature ID:** `023-calendar-scheduling`
**Inputs:** `speckit-prompts/023-calendar-scheduling/plan.md` · spec: `specs/023-calendar-scheduling/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). (Web calendar UI in React 19 + Vite was
  specified but is out of scope for this delivered slice — backend only.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  `@nestjs/swagger` (OpenAPI 3.1). Consumes the auth module (`JwtAuthGuard`, `Principal`, `CurrentUser`)
  and the enrollments module (`EnrollmentsService.listMine`). *(Specified-but-unused in this slice:
  Redis/BullMQ delayed jobs, `@nestjs/schedule` sweep, the 003 outbox/event bus, `@repo/shared-kernel`,
  TanStack Query / React Router web stack.)*
- **Storage:** PostgreSQL via `@repo/database` `getClient('primary')`. **No new models.** The calendar is
  a live read-model: it queries the existing `Assessment` table (`tenantId`, `courseId`, `dueAt`,
  `published`, `deletedAt`) joined logically with the caller's enrollments. *(Specified-but-not-built:
  `CalendarItem` projection table, `ReminderSchedule`, `ReminderDelivery` dedup ledger, `FeedToken`.)*
- **Testing:** Vitest — integration/invariant test (`calendar.invariant.test.ts`) against local Postgres,
  skipped when no test DB (`describe.skipIf(!hasTestDb)`): verifies enrollment scoping (unenrolled → 0
  items), tenant scoping, and ICS feed generation. *(Specified-but-not-built: unit tests for timezone
  projection, dedup-key derivation, reminder cancellation; async reminder idempotency tests.)*
- **Target Platform:** api (calendar read API + ICS feed endpoint). *(Specified worker + web SPA not
  built.)*
- **Project Type:** SpecKit Web-application structure within the 4-app monorepo
  (`apps/{api,web,admin,mobile}` + `packages/*`). This delivered slice touches only `apps/api`
  (`modules/calendar`), consolidated into a single module file.
- **Performance Goals:** calendar read query fast (single indexed `findMany` over `assessment` filtered by
  `tenantId` + `courseId IN (...)`, leveraging `@@index([tenantId, courseId])`); SC-007 (< 2s view) is a
  frontend target deferred with the UI. Reminder-latency SLOs (SC-003) deferred with the reminder pipeline.
- **Constraints:** tenant isolation (IV) on every read — `where.tenantId = actor.tenantId`; timezone
  correctness (XV) — `dueAt` stored UTC, serialized as ISO `Z`, rendered in viewer tz by the client;
  `/v1` versioning (X) via `@Controller({ version: '1' })`; feed authenticated via session (JWT), not yet
  token-gated. No non-idempotent POSTs in this slice (read-only endpoints), so no `Idempotency-Key`.
- **Scale/Scope:** tens of thousands of learners per organization; hundreds of upcoming items per person.
  Reminder fan-out and external-app feed polling load (cache/ETag) deferred with the unbuilt pipeline.

## Constitution Check

- [x] Gate 1 (pre-research): no violations for the delivered read-model scope. Deviations from the plan's
  full scope (reminders, projection table, token feed, web UI) recorded in Complexity Tracking.
- [x] Gate 2 (post-design): re-checked. Read model is tenant-scoped (IV); UTC-store/tz-render (XV); read
  endpoints under `/v1`; no cross-feature service calls except the allowed in-process enrollments port.

## Design notes

- **data-model.md:** No owned tables. `CalendarEvent` is an in-memory DTO projected from `Assessment`
  rows. The authoritative state lives in features 015/017. See `data-model.md` for the projection shape,
  invariants, and the indexes relied upon.
- **contracts/:** `GET /v1/calendar` (authenticated, upcoming items, earliest-first) and
  `GET /v1/calendar/ics` (authenticated, `text/calendar`). Both JWT-guarded. See `contracts/routes.md`.
  *(Specified-but-not-built: items/:id, reminder preferences GET/PUT, feed reset POST, token feed path.)*
- **application:** `CalendarService.upcoming(actor)` and `CalendarService.ics(actor)`. Logic lives in the
  service; it resolves the actor's enrolled course IDs via `EnrollmentsService.listMine`, then filters
  assessments. Read-only — no transactional boundary, no outbox emit.
- **infrastructure:** Direct Prisma access via `getClient('primary')` from within the service (this slice
  did not extract a separate repository port). ICS serialization is a local helper (`icsStamp`,
  CRLF-joined VCALENDAR/VEVENT lines) with summary sanitization.
- **presentation:** thin `CalendarController` under `@Controller({ path: 'calendar', version: '1' })`,
  guarded by `JwtAuthGuard`; `@CurrentUser()` supplies the `Principal`; ICS sets the `text/calendar`
  Content-Type header.
- **frontend:** Not built in this slice (web calendar screen specified but deferred).
- **observability:** inherited from the global Nest pipeline; no calendar-specific spans/metrics added in
  this slice (reminder-lag / cache-hit metrics deferred with the pipeline).
- **quickstart.md:** seed an enrollment (015) + a published assessment with a `dueAt` (017); confirm the
  item appears via `GET /v1/calendar` and in the ICS feed; confirm scoping/tenant isolation.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Delivered a live aggregation read model instead of an outbox-projected `CalendarItem` table | Ships the P1 viewing slice without the 003 event-bus dependency; assessment volume per learner is bounded and the source index makes the live query cheap | A projection table would add migration + consumer complexity for no read-latency win at current scale |
| Reminder pipeline (BullMQ jobs, dedup ledger, preferences, 021 fan-out) not built | P1 (single timezone-correct calendar) is the MVP and independently shippable; P2 reminders are an additive layer | Building the async pipeline first would block the viewing MVP and add DLQ/scheduler surface before it is needed |
| Feed authenticated by session (JWT) rather than a rotatable non-enumerable token | Keeps the feed correct and access-controlled with existing auth; token rotation is the P3 polish | A token table + reset endpoint is deferrable without leaking data (auth still gates the feed) |
| Direct Prisma access inside the service (no extracted repository port) | Two read-only methods over one table; a port adds indirection without testability gain here | Premature hexagonal extraction for a read-only slice |
