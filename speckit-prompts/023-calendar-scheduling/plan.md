Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `calendar` module that aggregates dated items from existing sources (assessment due-dates from
017, enrollment/course events from 015) into one per-person, timezone-correct view; schedules
opt-in reminders through the 003 backbone that fan out to 021 notifications; and serves an
authenticated personal ICS feed. The calendar OWNS no source-of-truth deadlines — it is a read model
plus a reminder scheduler. Producing features stay decoupled: calendar subscribes to outbox events
(`LearnerEnrolled`, assessment due-date created/changed/removed, course-event changes) to keep its
read model and reminder schedule fresh; it does NOT call 015/017 services directly (Art. XIV).

Constitution Check (gate 1 — before Phase 0): Art. VII (reliable async): reminder dispatch and feed
refresh are idempotent, retry-safe, off the request path, with DLQ + missed-tick alarms. Art. XV
(i18n): all moments stored UTC, rendered in viewer timezone; item labels/relative-time localized;
due-date timezone semantics inherited from 017's `DueDate` VO. Art. IV: calendar read model and feeds
are tenant-scoped. Art. XIV: single-subscriber-per-event ownership respected; no cross-feature calls.
Art. V: feed access is per-person token-gated, non-enumerable, resettable, rate-limited. Art. XI/XII/
XVII/XVIII/XX inherited via the DoD block. No deviations anticipated.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); React 19 + Vite for the web calendar UI.
- Primary Dependencies: NestJS 11, Prisma 7 (`@prisma/adapter-pg`), Redis + BullMQ (delayed reminder
  jobs + dedup locks), `@nestjs/schedule` (sweep tick), `@nestjs/swagger` (OpenAPI 3.1), the
  transactional outbox/event bus from 003, `@repo/shared-kernel`; an ICS-serialization utility; web:
  TanStack Query v5, React Router v7, `@repo/api-client`, `@repo/ui-web`, `@repo/design-tokens`,
  `@repo/i18n` (react-i18next).
- Storage: PostgreSQL — models `CalendarItem` (read-model projection of a source deadline/event),
  `ReminderSchedule`, `ReminderDelivery` (dedup ledger: person × item × lead-time, fired flag),
  `FeedToken` (per-person, rotatable). Prisma for CRUD/tx/projection upserts; raw SQL for the upcoming-
  items aggregate query (date-range + tenant + enrollment join) and `FOR UPDATE SKIP LOCKED` reminder
  picking.
- Testing: Vitest — unit (timezone projection, dedup key derivation, reminder-cancellation logic,
  ICS serialization), integration (projection upsert from outbox events, SKIP LOCKED picker, feed
  query, token reset), contract (OpenAPI + regenerated `@repo/api-client`), async (reminder
  idempotency/dedup, delayed jobs, stale-date cancellation, missed-tick). No new Art-II invariant is
  owned, but a tenant-isolation test on the calendar read model and feed runs in the suite.
- Target Platform: api (calendar read API + feed endpoint) + worker (reminder scheduler/dispatcher,
  projection consumer) + web SPA (learner/instructor calendar screen).
- Project Type: SpecKit Web-application structure (backend `apps/api` module + worker handlers +
  `apps/web` frontend) within the 4-app monorepo (`apps/{api,web,admin,mobile}` + `packages/*`);
  this feature touches `apps/api`, `apps/worker`, `apps/web`, plus `packages/{database,api-client,
  ui-web,design-tokens,i18n}`. No mobile work in this feature.
- Performance Goals: calendar month/upcoming query p95 < 300ms server-side (SC-007 view < 2s for 200
  items end-to-end); reminders delivered within 5 min p95 of scheduled moment (SC-003); feed response
  p95 < 500ms.
- Constraints: tenant isolation (IV) on every read-model row, query, and feed; reminders honor 021
  notification preferences and never bypass consent (VI); timezone-correct UTC-store/local-render (XV);
  reminder jobs idempotent + retry-safe with DLQ (VII); feed token-gated/non-enumerable/rate-limited
  (V/X); pagination/filter/sort + `/v1` on the read API (X); no `Idempotency-Key`-requiring writes —
  feed-token reset is the only mutation and is naturally idempotent per person.
- Scale/Scope: tens of thousands of active learners per organization; hundreds of upcoming items per
  person; reminder fan-out bounded by enrolled-population × due items; feed polled by external apps on
  their own cadence (cache + ETag to absorb load).

Design notes:
- data-model.md: `CalendarItem` projection (tenant_id, person scope via enrollment, source type +
  source id, title, item type deadline|event, start UTC, optional end, course ref, version);
  `ReminderSchedule` (item, person, lead-time, scheduled-at UTC, status); `ReminderDelivery` dedup
  ledger keyed (person, source id, lead-time) UNIQUE; `FeedToken` (person, opaque secret hash,
  rotated_at). Indexes: (tenant_id, person, start), (source_type, source_id) for projection upserts,
  unique reminder-dedup key. No append-only/extra migrations. Document that this is a derived read
  model — rebuildable from sources; the dedup ledger and feed tokens are the only authoritative state.
- contracts/: OpenAPI 3.1 routes — `GET /v1/calendar/items` (range + course filter, paginated),
  `GET /v1/calendar/items/:id`, `GET /v1/calendar/reminders/preferences` +
  `PUT /v1/calendar/reminders/preferences`, `POST /v1/calendar/feed/reset` (rotate token),
  `GET /v1/calendar/feed/:token.ics` (unauthenticated path but token-authorized, rate-limited,
  non-enumerable, returns `text/calendar`). Typed errors: 403 (feed token missing/invalid),
  422 (bad range/preference payload). Regenerate `@repo/api-client`.
- application: queries `GetCalendarItems`, `GetCalendarItem`, `GetReminderPreferences`,
  `RenderPersonalFeed`; commands `SetReminderPreferences`, `ResetFeedToken`,
  `ProjectCalendarItem`/`RemoveCalendarItem` (event-driven), `ScheduleReminders`,
  `DispatchDueReminders`. Use cases stay free of HTTP/SQL/Redis; timezone resolution and dedup-key
  derivation live in domain services.
- infrastructure: Prisma repos implementing calendar/reminder/feed ports; outbox consumer projecting
  source events into `CalendarItem` (single subscriber owner); BullMQ delayed jobs for per-reminder
  fire, plus an `@nestjs/schedule` sweep that picks due reminders with `FOR UPDATE SKIP LOCKED` and a
  Redis lock as backstop; Redis cache for hot upcoming-items queries (TTL + invalidate on projection
  write, key namespaced by tenant+person) and an ETag cache for the feed; reminder dispatch enqueues a
  notification request to 021 via its outbox-owned channel (calendar emits, notifications delivers).
- presentation: thin controllers; DTOs validated by `ValidationPipe` (whitelist + forbidNonWhitelisted);
  tenant-scope guard + policy/ability on every read; feed route guarded by token lookup, not session;
  rate-limit on the feed and reset routes.
- frontend: `apps/web` calendar screen (learner "Calendar" nav + instructor view) via TanStack Query
  over `@repo/api-client`; month grid + upcoming list with course filter and item-detail drawer;
  reminder-preference toggle; "subscribe / copy feed link" with reset; built from `@repo/ui-web` +
  `@repo/design-tokens`; renders in the user's timezone, localized labels and relative-time via
  `@repo/i18n`; light/dark; honors `prefers-reduced-motion`; WCAG 2.1 AA. Surface 403/422 explicitly.
- observability: OpenTelemetry spans on read queries, projection consumer, reminder sweep + dispatch,
  feed render; Pino logs with correlation IDs; metrics for reminder lag, reminder success/failure,
  duplicate-suppression count, projection-consumer lag, missed-tick alarm on the sweep, feed cache
  hit-rate. Document SLOs for reminder-delivery latency and view latency.
- quickstart.md: seed an enrollment (015) + an assessment with a due date (017); show the item appear
  on the calendar in two timezones; enable a reminder and watch it fire once into a notification (021);
  subscribe to the ICS feed, change the due date, confirm the old reminder cancels and the feed updates;
  reset the feed token and confirm the old link is dead.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
