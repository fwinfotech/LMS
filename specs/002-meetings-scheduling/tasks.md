# Tasks: Meeting Creation & Scheduling

**Input**: Design documents from `specs/002-meetings-scheduling/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md) (R1–R14), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `002-meetings-scheduling`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering
every acceptance criterion non-optional, and scheduling/admission-adjacent paths (join-link
privilege/scope, cancellation invalidation, DST correctness, reminder exactly-once, tenant
isolation, role/delegation) are named critical paths requiring the highest coverage (plan
Constitution Check XV + Phase 2 preview). The template's "tests optional" rule is overridden.
Within each user-story phase, API test tasks come first and MUST fail before the implementation
tasks make them pass.

**Organization**: Tasks are grouped by user story (US1–US8 from spec.md) so each story is an
independently implementable, independently testable increment. **Build order within the feature
is fixed by the feature's tasks note and plan Phase 2 preview**: instant + scheduled (US2) is the
MVP build prerequisite and ships **before** recurrence (US1), even though US1 is the headline P1
value; reminder *scheduling* lives here while reminder *delivery* stays feature 016 — the seam is
kept clean. Phase numbering therefore sequences US2 → US1 → US3 → US4 → US5 → US6 → US7 → US8
(dependency order), not raw story-number order.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US8 — present only on user-story phase tasks
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit
  OpenAPI + regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the
  contract repeats this sequence so stories stay independently deliverable.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install the feature's new (pure-JS) dependencies and document new environment
scaffolding. No behavior changes.

- [X] T001 Install backend scheduling/recurrence dependencies — run `pnpm --filter @repo/api add rrule luxon ics` and `pnpm --filter @repo/api add -D @types/luxon` (updates `apps/api/package.json`; all three runtime libs are pure-JS — no native build, no `pnpm-workspace.yaml allowBuilds` change per research R1/R2/R8 and plan Primary Dependencies)
- [X] T002 [P] Add the new scheduling env vars to `apps/api/.env.example` with safe defaults documented: `MEETINGS_MATERIALIZE_HORIZON_DAYS=90`, `JOIN_WINDOW_OPEN_MIN=15`, `JOIN_GRACE_MIN=15`, `REMINDER_OFFSETS_MIN=1440,10` (research R6/R7/R9, quickstart Prerequisites). No SFU/email/SMS/billing/calendar credentials — those stay behind ports/stubs (no live calls)
- [X] T003 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `MEETINGS_MATERIALIZE_HORIZON_DAYS` (int ≥ 1, default 90), `JOIN_WINDOW_OPEN_MIN` (int ≥ 0, default 15), `JOIN_GRACE_MIN` (int ≥ 0, default 15), and `REMINDER_OFFSETS_MIN` (comma-separated positive ints, default `[1440, 10]`, parsed to `number[]`) to `envSchema` + `ApiEnv` + the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Additive schema + migration, shared RBAC/audit/brand extensions, token-purpose +
audit-event-constructor + error-code extensions, and the four cross-feature ports with their safe
default adapters. Per the feature's tasks note and plan Phase 2 preview this blocks **every** user
story — no meeting behavior can be built until the schema, the extended guard inputs, and the
deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T004 Add the 7 new enums (`MeetingType`, `MeetingStatus`, `OccurrenceStatus`, `JoinLinkRole`, `RecurrenceFreq`, `ReminderState`, `ReminderChannel`) and 6 new models (`Meeting`, `RecurrenceRule`, `MeetingOccurrence`, `JoinLink`, `ReminderScheduleEntry`, `MeetingDelegation`) to `packages/database/prisma/schema.prisma` exactly per [data-model.md](./data-model.md) — including every index, `@@unique` (notably `MeetingOccurrence @@unique([meetingId, originalStartsAt])` and `ReminderScheduleEntry @@unique([occurrenceId, offsetMinutes, channel])` for idempotency), and `onDelete: Cascade` relation; additive only (no feature-001 model altered in this task)
- [X] T005 Add the single additive column + back-relations to the existing `Organization` model in `packages/database/prisma/schema.prisma`: `defaultTimezone String @default("Asia/Kolkata")` (R12/FR-010) plus the six new back-relations (`meetings`, `recurrenceRules`, `occurrences`, `joinLinks`, `reminderEntries`, `meetingDelegations`) per data-model.md "Changes to existing feature-001 models"; no existing column altered or removed (Article XVI additive migration) (depends on T004)
- [X] T006 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name meetings_scheduling`, then regenerate the client (`pnpm --filter @repo/database db:generate` / `postinstall`). No non-declarative SQL is added — `prisma/migrations-extra/append_only.sql` stays feature 009's deliverable (data-model.md Migration plan steps 1–2) (depends on T005)
- [X] T007 Register the 6 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`Meeting`, `RecurrenceRule`, `MeetingOccurrence`, `JoinLink`, `ReminderScheduleEntry`, `MeetingDelegation`) and re-export the new model types + enums from `packages/database/src/index.ts` (Article VII — every query via `createTenantClient` is forcibly org-scoped; data-model.md "Tenant-scoping registration") (depends on T006)
- [X] T008 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for each of the 6 new tenant-owned models and that addressing another org throws `TenantIsolationError` (mirrors the existing 001 coverage) (depends on T007)

### Shared packages (`packages/shared`)

- [X] T009 [P] Extend `packages/shared/src/rbac.ts`: add the 7 new permissions to the `PERMISSIONS` union (`meeting:create`, `meeting:read`, `meeting:read:any`, `meeting:update`, `meeting:cancel`, `meeting:delegate:manage`, `meeting:schedule:delegated`), add their FR-026/R5 grants to `ROLE_PERMISSIONS` (Owner/Admin → all incl. `:read:any`/`:delegate:manage`; HOST → `meeting:create/read/update/cancel`; **ASSISTANT → `meeting:read`, `meeting:schedule:delegated`, AND `meeting:create/update/cancel`** — the role-only guard has no alternative-permission path, so the Assistant must hold the write permissions to reach the delegated create/edit/cancel surfaces; the live-delegation requirement is enforced at the service layer in T085, exactly like HOST own-scope is a query filter (R5); PARTICIPANT → none; AUDITOR → `meeting:read`/`meeting:read:any` read-only), add the mutating ones (`meeting:create/update/cancel`, `meeting:delegate:manage`) to `MUTATING_PERMISSIONS`, and add `meeting:delegate:manage` to `PRIVILEGED_PERMISSIONS` (MFA-gated per delegations.md) — HOST/Assistant scope (own / delegated) stays a query-and-service-layer concern, never a guard concern (R5)
- [X] T010 [P] Extend `packages/shared/src/audit.ts`: add a sibling `MEETING_ACTIONS` const-array export with the 19 meeting actions from data-model.md "Audit event catalog" (`meeting.created`, `meeting.updated`, `meeting.rescheduled`, `meeting.cancelled`, `meeting.started`, `meeting.ended`, `occurrence.updated`, `occurrence.rescheduled`, `occurrence.skipped`, `occurrence.cancelled`, `series.updated`, `series.cancelled`, `joinlink.issued`, `joinlink.revoked`, `reminder.scheduled`, `reminder.fired`, `reminder.skipped`, `delegation.granted`, `delegation.revoked`), add the derived `MeetingAction` type (`(typeof MEETING_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to `IdentityAccessAction | MeetingAction` so the typed meeting constructors (T016) type-check against the port (R13). NOTE: this is the *compile-time* type only — the API recorder's *runtime* known-actions allowlist is a separate `Set` in `apps/api` and is widened in T016b (widening the type here does NOT widen that Set; without T016b every meeting event throws `Unknown audit action` at runtime)
- [X] T011 [P] Add the two missing branded id helpers to `packages/shared/src/brand.ts`: `OccurrenceId` and `JoinLinkId` types + `toOccurrenceId`/`toJoinLinkId` constructors (`MeetingId`/`toMeetingId` already exist) (plan structure / data-model.md Migration plan step 4)
- [X] T012 Export the extended `rbac`, `audit`, and brand additions from `packages/shared/src/index.ts` if not already re-exported wholesale, and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T009, T010, T011 — single shared barrel)
- [X] T013 [P] Extend `packages/shared/src/rbac.test.ts`: assert each new meeting permission's role grants against `ROLE_PERMISSIONS` per the R5 matrix (Owner/Admin org-wide incl. `:read:any`/`:delegate:manage`; HOST create/read/update/cancel; **ASSISTANT read + `:schedule:delegated` + create/update/cancel** — the role holds the write permissions; delegation is the service-layer gate; PARTICIPANT none; **AUDITOR read-only — assert AUDITOR (and PARTICIPANT) hold ZERO of the mutating meeting permissions**, i.e. the "zero mutating" assertion applies to Auditor/Participant, NOT to Assistant), and that `meeting:delegate:manage` is in both `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS` (depends on T012)

### API foundation (`apps/api`)

- [X] T014 [P] Extend `apps/api/src/auth/token.service.ts`: add `meeting_host` and `meeting_participant` to the `TokenPurpose` union with `MeetingJoinPayload` (`mid`, `oid?`, `org`, `role`, exp) sign/verify helpers, reusing the existing HS256 sign/verify plumbing and `purpose` claim discipline so the token can never be replayed across flows (R3). The DB `JoinLink` row remains authoritative on every use — the token is convenience only
- [X] T015 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` with the 15 new codes from contracts/README.md (`INVALID_MEETING_STATE`, `MEETING_START_IN_PAST`, `INVALID_DURATION`, `RECURRENCE_EMPTY`, `INVALID_RECURRENCE_RULE`, `INVALID_TIMEZONE`, `PLAN_LIMIT_EXCEEDED`, `DELEGATION_REQUIRED`, `JOIN_LINK_INVALID`, `JOIN_LINK_REVOKED`, `JOIN_LINK_EXPIRED`, `MEETING_NOT_STARTED`, `MEETING_ENDED`, `MEETING_CANCELLED`, `LINK_SCOPE_MISMATCH`) with their bound HTTP statuses (400/403/409 per the table); the existing global exception filter envelope is reused unchanged
- [X] T016 [P] Create typed meeting audit-event constructors in new file `apps/api/src/audit/meeting-events.ts` mirroring `apps/api/src/audit/identity-access-events.ts`: one constructor per `MEETING_ACTIONS` entry, each structurally excluding tokens/secrets from `oldValue`/`newValue` (e.g. `joinlink.issued` carries only `role`/`scope`/`validUntil`, never the token — data-model.md Payload rule); all emit through the existing `AuditRecorder` port (R13, recorded Article XIV exception inherited from 001) (depends on T010)
- [X] T016b Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS = new Set(IDENTITY_ACCESS_ACTIONS)` and throws `Unknown audit action` for anything absent (line ~14). Change it to `new Set([...IDENTITY_ACCESS_ACTIONS, ...MEETING_ACTIONS])` (importing `MEETING_ACTIONS` from `@repo/shared`) so meeting events pass the allowlist at runtime. WITHOUT this, every `meeting.*`/`occurrence.*`/`series.*`/`joinlink.*`/`reminder.*`/`delegation.*` emission throws at runtime and all backend meeting tests (T021/T022/T034…) fail. The `scrub()` backstop is unchanged. (depends on T010; must land in Foundational before any user-story backend phase emits a meeting audit event)

### Cross-feature ports + default adapters (Deferred dependencies — plan)

- [X] T017 [P] Create `apps/api/src/meetings/plan-limits.port.ts`: `PlanLimitsPort` interface (`getLimits(organizationId): Promise<{ maxDurationMinutes: number | null; maxConcurrentActiveMeetings: number | null }>`) + the default `UnlimitedPlanLimitsAdapter` returning `{ null, null }` (R4/C4 — feature 015 seam; `null` ⇒ unbounded ⇒ creation proceeds)
- [X] T018 [P] Create `apps/api/src/meetings/notification.port.ts`: `NotificationPort` interface with `reminderDue(intent)` exactly as in contracts/reminders.md (organizationId, meetingId, occurrenceId, dueAt, offsetMinutes, recipientScope, channel, stale, correlationId) + the default `LoggingNotificationAdapter` that logs the delivery *intent* and sends nothing. **The adapter does NOT emit the `reminder.fired` audit event** — that audit is owned solely by the `ReminderSweeper` (T076), the component performing the `PENDING → FIRED` transition, so audit emission is exactly-once and independent of the bound adapter (R9/C9 — feature 016 seam; scheduling truth lives here)
- [X] T019 [P] Create `apps/api/src/meetings/meeting-template.port.ts`: `MeetingTemplatePort` interface (`resolve(organizationId, templateId): Promise<ResolvedTemplateConfig>` returning admission policy, recording default, layout/mode, reminder offsets, `requiredSteps[]`) + the default `NoTemplateAdapter` returning the org's plain defaults so a no-template meeting is clearly unassociated (R10/C8 — feature 011 seam; resolved values are snapshotted at creation, required steps recorded never skipped)
- [X] T020 [P] Create `apps/api/src/meetings/calendar-sync.port.ts`: declare the `CalendarSyncPort` interface only — **no adapter, no Google/Microsoft/Apple calls** (V2 seam, C7/FR-034); a one-line doc comment records that `.ics` export is the only calendar surface tonight and the model already carries everything a future sync needs

**Checkpoint**: Schema migrated + tenant-scoped, shared matrix/audit/brand extended, token purposes + error codes + meeting audit constructors + the runtime recorder allowlist widened (T016b) + the four ports ready — user-story phases can begin.

---

## Phase 3: User Story 2 — Practitioner creates an instant or scheduled meeting (Priority: P1) 🎯 MVP

**Goal**: A permitted member starts a meeting immediately (INSTANT → `STARTED`, host + participant
links issued at once) or schedules a one-off (SCHEDULED, stored as UTC instant + IANA timezone),
joinable only within its window; creation and link issuance audited; per-attendee local-time
display.

**Independent Test** (spec): create an instant meeting → immediately active with valid
host/participant links; create a scheduled meeting → not joinable before the window opens, joinable
within it.

**Why first** (plan + tasks note): instant + scheduled is the minimum viable capability and the
foundational slice every other story (recurrence, links, cancel, templates, reminders) composes on.

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T021 [P] [US2] Integration test `apps/api/test/us2-instant-scheduled.spec.ts` — **US2-AS1**: `POST /orgs/:orgId/meetings` INSTANT → 201, status `STARTED`, host + participant `joinLinks` issued, `conflicts: []`, `meeting.created` + `meeting.started` + `joinlink.issued`×2 audited; **US2-AS2**: SCHEDULED with `startsAt`+`durationMinutes`+`timezone` → 201 status `SCHEDULED`, one occurrence materialized storing an absolute UTC `startsAt` + the IANA `timezone`; **US2-AS5**: response instants are UTC + the meeting `timezone` is present for viewer-local conversion; edge cases: non-positive `durationMinutes` → 400 `INVALID_DURATION`, past `startsAt` → 400 `MEETING_START_IN_PAST`, bad IANA id → 400 `INVALID_TIMEZONE` (FR-001, FR-002, FR-004, FR-007)
- [X] T022 [P] [US2] Integration test `apps/api/test/meeting-audit-completeness.spec.ts` (SC-007) — assert every meeting create/start path emits the exact audit actions with actor, target, before/after where applicable, timestamp, and a correlation id; assert no audit payload anywhere contains a raw token/url/secret (the `joinlink.issued` payload carries only role/scope/validUntil); structured around the `MEETING_ACTIONS` catalog so gaps are caught as the feature grows (grows with later phases; first assertions land here) (FR-025, R13)

### Backend implementation for User Story 2

- [X] T023 [US2] Create the meetings DTOs in `apps/api/src/meetings/dto/meetings.dto.ts`: discriminated create DTO (`type: INSTANT | SCHEDULED | RECURRING`) with class-validator rules (positive `durationMinutes`, IANA `timezone` validator, ISO `startsAt`, optional `reminderOffsetsMinutes`, optional `templateId`, optional `hostAccountId`) and **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata); plus the `MeetingDto`/`OccurrenceDto`/`JoinLinkDto`/`ConflictDto`/`RecurrenceDto` response shapes from meetings.md
- [X] T024 [US2] Create `MeetingsModule` + the meetings service core in `apps/api/src/meetings/meetings.module.ts` and `apps/api/src/meetings/meetings.service.ts`: INSTANT + SCHEDULED creation (validation → plan-limit check via `PlanLimitsPort` → template resolution via `MeetingTemplatePort` snapshot into `appliedTemplateConfig`+`requiredSteps` → create `Meeting` (INSTANT in `STARTED`) + single `MeetingOccurrence` → issue host + participant `JoinLink`s → schedule reminders → audit), the non-blocking host-overlap `conflicts` computation (C5), all via the request-scoped tenant client; register the three default port adapters (T017–T019) and `ScheduleModule` discovery here (depends on T023, T017, T018, T019)
- [X] T025 [US2] Create `apps/api/src/meetings/meetings.controller.ts` with the create + read + list + lifecycle endpoints from meetings.md: `POST /orgs/:orgId/meetings` (`meeting:create`), `GET /orgs/:orgId/meetings` (`meeting:read`/`:read:any`, HOST/Assistant auto-filtered to own/delegated, cursor pagination), `GET /orgs/:orgId/meetings/:meetingId` (404 for another host's meeting under HOST own-scope), `POST .../start` and `POST .../end` (`meeting:update`, valid-transition only → 409 `INVALID_MEETING_STATE`); `@OrgScoped()` + `@RequirePermission(...)` per endpoint (depends on T024)
- [X] T026 [US2] Implement the HOST own-scope query filter in `apps/api/src/meetings/meetings.service.ts` (list + read apply `hostAccountId = self` / delegated-host set at the data-access layer for HOST/ASSISTANT, org-wide for Owner/Admin/Auditor — R5) and the plan-limit enforcement point (configured `maxDurationMinutes`/`maxConcurrentActiveMeetings` exceeded → 403 `PLAN_LIMIT_EXCEEDED`; unconfigured ⇒ proceed) (depends on T024)

### API client regeneration (after US2 backend)

- [X] T027 [US2] Regenerate the typed client: `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T023–T026)

### Frontend for User Story 2 (after T027)

- [X] T028 [US2] Web meetings data layer: `apps/web/src/hooks/use-meetings.ts` (TanStack Query over `@repo/api-client` only — list/get/create/start/end) and extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the meeting endpoints (single mock layer, Article XX)
- [X] T029 [P] [US2] Web meeting list page `apps/web/src/pages/meetings/index.tsx`: practitioner's meeting list with each row's `nextOccurrenceStartsAt` rendered in the **viewer's** local timezone (with zone indicated) via the shared date formatter; typed empty/loading/error states (depends on T028)
- [X] T030 [P] [US2] Web create-meeting page `apps/web/src/pages/meetings/create.tsx`: RHF + Zod form for INSTANT and SCHEDULED (timezone-aware start picker defaulting to org/host tz, duration), typed `INVALID_DURATION`/`MEETING_START_IN_PAST`/`INVALID_TIMEZONE` error states, and a shareable-link panel rendering the returned host + participant `joinLinks[].url`; WCAG 2.2 AA labels/focus order (depends on T028)
- [X] T031 [P] [US2] Web meeting detail page `apps/web/src/pages/meetings/detail.tsx`: meeting metadata in viewer-local time, host link vs participant link panel, start/end controls for the host with typed 409 `INVALID_MEETING_STATE` handling (depends on T028)
- [X] T032 [US2] Wire web meeting routes in `apps/web/src/app.tsx` and add all US2 i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` (no hardcoded strings — constitution cross-cutting; participant-facing labels default to the tele-therapy vocabulary, "Practitioner" for HOST, per Article II) (depends on T029, T030, T031)
- [X] T033 [US2] Web meeting component tests `apps/web/src/pages/meetings/meetings.test.tsx`: create instant (links rendered), create scheduled (timezone-aware display), duration/past-start error states surfaced, list renders viewer-local times — all via typed MSW handlers (depends on T032)

**Checkpoint**: US2 fully functional — instant + scheduled meetings can be created and managed end-to-end; the foundational slice every other story builds on is in place.

---

## Phase 4: User Story 1 — Practitioner schedules a recurring weekly client session (Priority: P1)

**Goal**: A recurring series defined by an RRULE, expanded against the stored IANA timezone into
per-occurrence UTC instants with DST-correct wall-clock preservation; per-occurrence vs whole-series
edit/reschedule/skip/cancel semantics; a rolling materialization horizon extended server-side; all
changes audited.

**Independent Test** (spec): create a weekly series with an end-by-count, verify the expected
occurrences exist with correct UTC instants and per-attendee local-time display (incl. one straddling
a DST boundary), edit a single occurrence, then cancel the series — only future occurrences affected.

**Why after US2** (tasks note): recurrence composes on the simpler instant/scheduled path; the
`Meeting`/`MeetingOccurrence`/`JoinLink`/reminder machinery from US2 is reused.

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T034 [P] [US1] Integration test `apps/api/test/us1-recurrence-dst.spec.ts` (CRITICAL PATH, SC-003) — **US1-AS1**: RECURRING weekly Tuesdays 16:00 `Asia/Kolkata` ×8 → exactly 8 occurrences on consecutive Tuesdays, each storing an absolute UTC `startsAt` + the meeting `timezone`, `meeting.created` audited; **US1-AS2**: a series spanning a DST transition in a DST-observing display zone (e.g. `America/New_York`) keeps each occurrence's wall-clock local time ("4:00 PM") while the UTC instant shifts by the offset change — no occurrence drifts an hour; spring-forward gap → next valid instant, fall-back overlap → earlier offset (R2); edge cases: zero-occurrence rule → 400 `RECURRENCE_EMPTY`, malformed/unsupported FREQ → 400 `INVALID_RECURRENCE_RULE`, unbounded rule materializes only up to the horizon (FR-003, FR-008, FR-009, FR-011, FR-012)
- [X] T035 [P] [US1] Integration test `apps/api/test/single-vs-series-edit.spec.ts` (CRITICAL PATH, SC-004) — **US1-AS3**: `PATCH .../occurrences/:id` moving one occurrence to another day → only that occurrence changes (`isOverride: true`, `originalStartsAt` preserved as the RECURRENCE-ID), all others unchanged, `occurrence.rescheduled` audited; **US1-AS4**: `PATCH .../series` changing the weekly time → future not-yet-started non-overridden occurrences adopt it, already-started/ended unchanged, prior overrides preserved unless `resetOverrides: true`, `series.updated` audited; **US1-AS6**: `POST .../occurrences/:id/skip` → that date `SKIPPED`, rest intact, that occurrence's links/reminders invalidated; editing a started/ended/cancelled occurrence → 409 `INVALID_MEETING_STATE`; editing an occurrence to a past time → 400 `MEETING_START_IN_PAST` (FR-013, FR-014, FR-015)

### Backend implementation for User Story 1

- [X] T036 [US1] Create `apps/api/src/meetings/recurrence.service.ts`: RRULE expansion via `rrule` + DST-correct wall-clock→UTC conversion via `luxon` (`DateTime.fromObject({...}, { zone })` inspecting `.isValid`/offset for gap/overlap resolution per R2), producing ordered occurrence instants from `firstStartLocal` + the recurrence rule within `[start, min(seriesEnd, now+horizon)]`; reject zero-occurrence rules (`RECURRENCE_EMPTY`) and malformed rules (`INVALID_RECURRENCE_RULE`); store the canonical RFC 5545 RRULE string for `.ics` reuse (R1/R8)
- [X] T037 [US1] Extend `apps/api/src/meetings/meetings.service.ts` create path to handle RECURRING: persist the `RecurrenceRule` (rrule string + structured `freq`/`interval`/`byWeekday`/`count`/`until` + `materializedTo` watermark), materialize occurrences via `recurrence.service.ts` (idempotent via `@@unique(meetingId, originalStartsAt)`), and issue **per-occurrence-scoped** join links + per-occurrence reminders by default (FR-021, R3) (depends on T036)
- [X] T038 [US1] Create the occurrences surface in `apps/api/src/meetings/occurrences.controller.ts` + `apps/api/src/meetings/occurrences.service.ts` per occurrences.md: `GET .../occurrences` (list, reflects `SKIPPED`/`isOverride`, cursor pagination), `GET .../occurrences/:occurrenceId`, `PATCH .../occurrences/:occurrenceId` (single-occurrence edit/reschedule → `isOverride: true`, recompute that occurrence's reminders, keep its links; 409/400 per contract), `POST .../occurrences/:occurrenceId/skip` (→ `SKIPPED`, invalidate occurrence links + cancel its reminders), `POST .../occurrences/:occurrenceId/cancel` (→ `CANCELLED`, invalidate links + cancel reminders); `meeting:update`/`meeting:cancel` per endpoint; all audited via the meeting-event constructors (depends on T037)
- [X] T039 [US1] Implement the series-edit + series-cancel endpoints in `apps/api/src/meetings/occurrences.controller.ts` + service per occurrences.md: `PATCH .../series` (re-anchor `firstStartLocal`/duration/rule → re-materialize future non-overridden occurrences, preserve overrides unless `resetOverrides`, recompute reminders/links for changed occurrences, `series.updated` audit) and `POST .../series/cancel` (future occurrences → `CANCELLED` with links/reminders invalidated, past retained, meeting → `CANCELLED`, `series.cancelled` + per-occurrence audits) (depends on T038)
- [X] T040 [US1] Create the rolling-horizon materialization sweeper `apps/api/src/meetings/materialization.sweeper.ts`: `@nestjs/schedule` cron (hourly), claims `RecurrenceRule` rows due for extension (`materializedTo < now + horizon` and series not ended) with `SELECT … FOR UPDATE SKIP LOCKED`, extends occurrences idempotently, advances `materializedTo`, and logs a per-run structured heartbeat so a missed tick is detectable (R6, Article X health-monitored; mirrors the 001 `invitation-expiry.sweeper.ts` idiom); register in `MeetingsModule` (depends on T037)

### API client regeneration (after US1 backend)

- [X] T041 [US1] Regenerate `@repo/api-client` (`pnpm --filter @repo/api-client generate`), commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`, verify `pnpm -r typecheck` green (depends on T036–T040)

### Frontend for User Story 1 (after T041)

- [X] T042 [US1] Extend `apps/web/src/hooks/use-meetings.ts` with occurrence + series operations (list/get occurrences, single-occurrence edit/skip/cancel, series edit/cancel) and add the corresponding typed openapi-msw handlers to `apps/web/src/test/msw.ts`
- [X] T043 [P] [US1] Web recurrence editor in `apps/web/src/pages/meetings/create.tsx` (extend) + `apps/web/src/pages/meetings/recurrence-editor.tsx`: RECURRING form (freq/interval/weekday/end-by-count-or-date) with timezone-aware first-occurrence picker, RHF + Zod; typed `RECURRENCE_EMPTY`/`INVALID_RECURRENCE_RULE` states (depends on T042)
- [X] T044 [P] [US1] Web occurrence management on `apps/web/src/pages/meetings/detail.tsx` (extend): occurrence list in viewer-local time with `SKIPPED`/override badges, single-occurrence reschedule/skip/cancel controls, and a clear single-vs-series choice (this occurrence vs the whole series) for edit/cancel; typed 409 `INVALID_MEETING_STATE` handling (depends on T042)
- [X] T045 [US1] Add US1 i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` (recurrence, single-vs-series, occurrence states) and wire any new route in `apps/web/src/app.tsx` (depends on T043, T044)
- [X] T046 [US1] Web recurrence component tests `apps/web/src/pages/meetings/recurrence.test.tsx`: create a weekly series (occurrences listed), single-occurrence reschedule changes only that row, series edit vs single-occurrence edit choice surfaced, viewer-local time rendering across a DST boundary — via typed MSW handlers (depends on T045)

**Checkpoint**: US1 + US2 — recurrence with DST correctness and single-vs-series semantics provable by the critical-path suites.

---

## Phase 5: User Story 3 — Participant joins from a simple link without an account (Priority: P1)

**Goal**: A participant opens a participant link, supplies only a display name (no account/password/
email), and proceeds toward the session via the feature-001 guest model; the link is scoped to its
meeting/occurrence, time-bounded to the join window, revocable, and never confers host controls;
host links grant host privileges.

**Independent Test** (spec): issue a participant link, open it unauthenticated, confirm only a
display name is requested and the resulting identity has zero host capabilities, and that the link is
rejected for any other meeting and after revocation/expiry.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T047 [P] [US3] Integration test `apps/api/test/join-link-scope-privilege.spec.ts` (CRITICAL PATH, SC-005) — **US3-AS1**: `POST /join/participant` with a valid participant token + display name → 201 `guest`+`guestToken` (reusing the 001 guest identity), no account/password/email field accepted; **US3-AS2**: the resulting identity has participant scope only and cannot perform any host action (a participant token on `/join/host` → 403); **US3-AS3**: `POST /join/host` with a host token → host-scoped token; **US3-AS4**: a token used for a different meeting/occurrence → 403 `LINK_SCOPE_MISMATCH`; **US3-AS5**: expired/revoked link → 403 `JOIN_LINK_EXPIRED`/`JOIN_LINK_REVOKED` and **no identity created**; **US3-AS6**: a per-occurrence link admits only to its occurrence; `POST /join/resolve` returns `joinState` (`OPEN`/`NOT_YET_STARTED`/`ENDED`/`CANCELLED`) + `startsAt`+`timezone` and never admits (FR-017..FR-022)
- [X] T048 [P] [US3] Integration test `apps/api/test/join-window.spec.ts` — `POST /join/participant` before the window opens → 409 `MEETING_NOT_STARTED` (body carries `startsAt`+`timezone`), after end+grace → 409 `MEETING_ENDED`, for a cancelled meeting/occurrence → 409 `MEETING_CANCELLED`; window defaults 15m open / 15m grace honored from env (FR-020, R7, US2-AS3/AS6)

### Backend implementation for User Story 3

- [X] T049 [US3] Create the join-links service in `apps/api/src/meetings/join-links.service.ts`: mint a `meeting_host`/`meeting_participant` token via the extended `TokenService` and persist a `JoinLink` row (storing `tokenHash` = SHA-256 of the token, never the raw token — mirrors 001 `Invitation.tokenHash`), with `validFrom`/`validUntil` from the join window (R7); a DB-authoritative `verify(token)` re-checking scope (meeting/occurrence) + `revokedAt` + window on **every** use (returns typed `JOIN_LINK_INVALID`/`_REVOKED`/`_EXPIRED`/`LINK_SCOPE_MISMATCH`/`MEETING_NOT_STARTED`/`MEETING_ENDED`/`MEETING_CANCELLED`); a `revoke` that flips `revokedAt` (R3)
- [X] T050 [US3] Create the member join-link endpoints in `apps/api/src/meetings/join-links.controller.ts` per join-links.md: `POST .../join-links` (`meeting:update`; mint an extra host/participant or per-occurrence link, `url` returned once, `joinlink.issued` audited; 409 if meeting/occurrence cancelled/ended), `GET .../join-links` (`meeting:read`/`:read:any`; `url` omitted on list — raw token shown only at issuance), `DELETE .../join-links/:linkId` (`meeting:update`; 204; 409 `JOIN_LINK_REVOKED` if already revoked; `joinlink.revoked` audited) (depends on T049)
- [X] T051 [US3] Create the public join controller in `apps/api/src/meetings/join.controller.ts` (`@Public()`) per join-links.md, composing the **feature-001 guest flow**: `POST /join/resolve` (resolve token → `PublicMeetingDto`+`role`+`joinState`+`startsAt`+`timezone`, no admission, refusals → `guest.entry_refused`), `POST /join/participant` (validate participant link + window → create/look-up the backing `GuestJoinAuthorization` with `meetingRef` = occurrence/meeting id → run the standard `POST /guest/identify` logic → return `guest`+`guestToken`+`PublicMeetingDto`; `guest.identified` on success), `POST /join/host` (validate host link → short-lived host-scoped token for features 003/004); participant path **never** issues a host token (FR-022/US3-AS2) (depends on T049)

### API client regeneration (after US3 backend)

- [X] T052 [US3] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T049–T051)

### Frontend for User Story 3 (after T052)

- [X] T053 [US3] Web join surface `apps/web/src/pages/join/index.tsx` (extend the existing 001 guest join page) + `apps/web/src/hooks/use-join.ts`: resolve the token to drive the **"starts at &lt;your local time&gt;" / "not yet started" / "cancelled" / "ended"** states (viewer-local conversion), then a **display-name-only** participant join reusing the 001 guest flow (guest token kept for resume); typed `JOIN_LINK_*`/`LINK_SCOPE_MISMATCH`/`MEETING_NOT_STARTED`/`MEETING_ENDED`/`MEETING_CANCELLED` states with clear explanations; zero account-creation steps (Article III); WCAG 2.2 AA (labels, focus, error announcements). Add the typed openapi-msw handlers for `/join/*` to `apps/web/src/test/msw.ts`
- [X] T054 [US3] Wire the join route in `apps/web/src/app.tsx` (reuse/extend `/join/:joinToken`) + US3 i18n keys in `apps/web/src/locales/en.ts`/`hi.ts` (depends on T053)
- [X] T055 [US3] Web join page tests `apps/web/src/pages/join/meeting-join.test.tsx`: resolve → local-time "starts at" state, display-name-only participant join, not-yet-started/ended/cancelled states rendered, expired/revoked refusals shown with no identity, accessibility assertions — via typed MSW handlers (depends on T054)

**Checkpoint**: All three P1 stories done — instant/scheduled + recurrence + low-friction scoped join independently verified.

---

## Phase 6: User Story 4 — Cancelling or rescheduling invalidates links and is audited (Priority: P2)

**Goal**: Cancelling a meeting or occurrence immediately invalidates all its join links, moves it to
`CANCELLED`, cancels its pending reminders, and is audited with actor/target/before-after/timestamp/
correlation id; rescheduling stores the new instant, keeps links valid unless explicitly revoked,
recomputes pending reminders, keeps per-attendee local display correct; acting on an incompatible
state is rejected with no change.

**Independent Test** (spec): create a meeting, capture its links, cancel it → links rejected and the
cancellation appears in the audit trail with correct fields; reschedule → new time displays correctly
per attendee and the change is recorded.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T056 [P] [US4] Integration test `apps/api/test/cancel-invalidates-links.spec.ts` (CRITICAL PATH, SC-006) — **US4-AS1**: `POST .../cancel` → status `CANCELLED`, **all** join links invalidated immediately, future occurrences cancelled, pending reminders cancelled, past occurrences retained, `meeting.cancelled` + `joinlink.revoked`×N + `reminder.skipped`/cancelled audited; **US4-AS2**: re-resolving a previously valid link after cancel → 403 `JOIN_LINK_REVOKED` / 409 `MEETING_CANCELLED`, not admitted; **US4-AS5**: editing/rescheduling a cancelled or ended meeting → 409 `INVALID_MEETING_STATE` with no change (FR-023, FR-024)
- [X] T057 [P] [US4] Integration test `apps/api/test/reschedule.spec.ts` — **US4-AS3**: `POST .../reschedule` to a new start → new absolute instant stored, existing links **stay valid** unless explicitly revoked, pending reminders recomputed (FR-037), each attendee sees the new time in their own local zone; **US4-AS4**: the reschedule emits `meeting.rescheduled` with old/new `startsAt` + correlation id; past `startsAt` → 400 `MEETING_START_IN_PAST`; cancelled/ended → 409 `INVALID_MEETING_STATE` (FR-023, US4-AS3/AS4); reschedule across a DST boundary keeps display + instant consistent (edge case)

### Backend implementation for User Story 4

- [X] T058 [US4] Implement `PATCH /orgs/:orgId/meetings/:meetingId` (edit non-temporal metadata: title/duration/admission-recording-layout defaults/reminder offsets; `meeting:update`; 409 `INVALID_MEETING_STATE` for cancelled/ended; `meeting.updated` old/new audited) and `POST .../reschedule` (non-recurring reschedule; `meeting:update`; new instant, links kept, reminders recomputed via the reminders service; `meeting.rescheduled` audited) in `apps/api/src/meetings/meetings.controller.ts` + `meetings.service.ts` (depends on T024)
- [X] T059 [US4] Implement `POST /orgs/:orgId/meetings/:meetingId/cancel` in `apps/api/src/meetings/meetings.service.ts`: transition to `CANCELLED`, revoke **all** the meeting's `JoinLink` rows in-transaction (the DB row is authoritative so revocation is immediate — FR-023), cancel future occurrences + their links, transition pending reminders to `CANCELLED`, retain past occurrences; emit `meeting.cancelled` + `joinlink.revoked` per link + `reminder` cancellations; reject already-cancelled/ended with 409 `INVALID_MEETING_STATE` (depends on T058, and the reminders service T061 for reminder cancellation — wire the call)

### API client regeneration (after US4 backend)

- [X] T060 [US4] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T058, T059)

### Frontend for User Story 4 (after T060)

- [X] T061 [P] [US4] Web cancel + reschedule controls on `apps/web/src/pages/meetings/detail.tsx` (extend): cancel with a confirm dialog (warns links will stop working), reschedule with a timezone-aware picker, typed `INVALID_MEETING_STATE`/`MEETING_START_IN_PAST` states; after cancel, the link panel reflects revoked links; extend `apps/web/src/hooks/use-meetings.ts` + `apps/web/src/test/msw.ts` with cancel/reschedule handlers
- [X] T062 [US4] Add US4 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and component tests `apps/web/src/pages/meetings/cancel-reschedule.test.tsx`: cancel invalidates the rendered links + shows the cancellation state, reschedule shows the new local time, invalid-state error surfaced — via typed MSW handlers (depends on T061)

**Checkpoint**: US4 — cancellation safety (immediate link invalidation) and audited reschedule provable.

---

## Phase 7: User Story 5 — Admin preconfigures meetings via vertical templates (Priority: P2)

**Goal**: Creating a meeting from a referenced (stub) template applies the resolved defaults
(admission policy, recording default, layout/mode, reminder flow) in one action and records both the
template reference and the concrete resolved values on the meeting (so later template edits don't
rewrite history); template-declared required steps are recorded, never silently skipped; a
no-template meeting uses plain org defaults.

**Independent Test** (spec): create a meeting referencing a stub template → the meeting records the
reference + resolved values; create one without a template → plain org defaults, no template
association.

**Note**: the template catalog + required-step *enforcement* are feature 011 (consumed here via
`MeetingTemplatePort`, default `NoTemplateAdapter`); this story covers only how scheduling *consumes*
a template (C8/R10).

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T063 [P] [US5] Integration test `apps/api/test/template-application.spec.ts` — **US5-AS1**: create with a `templateId` (resolved via a test `MeetingTemplatePort` binding) → the meeting inherits the resolved defaults in one action and records the template reference + resolved values; **US5-AS2**: the meeting is traceable to the template + the specific `appliedTemplateConfig` snapshot (a later template change does not alter it — FR-030); **US5-AS3**: create without a template → plain org defaults, `templateId: null`, clearly unassociated; **US5-AS4**: a template declaring required steps → `requiredSteps[]` recorded on the meeting and **not** skipped (FR-029/FR-030/FR-031, C8)

### Backend implementation for User Story 5

- [X] T064 [US5] Wire template consumption into the create path in `apps/api/src/meetings/meetings.service.ts`: when `templateId` is present, call `MeetingTemplatePort.resolve(...)`, snapshot the resolved config into `Meeting.appliedTemplateConfig`, set `Meeting.templateId`, and record `Meeting.requiredSteps[]`; when absent, the `NoTemplateAdapter` supplies plain org defaults and `templateId` stays null; required steps are recorded, never enforced/skipped here (the `meeting.created` audit payload includes `templateId`) (depends on T024, T019). *(No new endpoint — extends create; if the contract surface is unchanged, the existing client suffices; otherwise include a client regen.)*

### API client regeneration (after US5 backend, only if the contract changed)

- [X] T065 [US5] If T064 changed any request/response shape (e.g. exposing `appliedTemplateConfig`/`requiredSteps` on `MeetingDto`), regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; otherwise record "no contract change" (depends on T064)

### Frontend for User Story 5 (after T065)

- [X] T066 [P] [US5] Web template selector on `apps/web/src/pages/meetings/create.tsx` (extend): an optional template picker (list from the stub catalog; "no template" default), showing which defaults a chosen template will apply and any required steps it declares; typed states when no templates exist; extend `apps/web/src/hooks/use-meetings.ts`/`msw.ts` as needed
- [X] T067 [US5] Add US5 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and a component test `apps/web/src/pages/meetings/template-select.test.tsx`: choosing a template surfaces its resolved defaults + required steps on the create form; no-template path uses org defaults — via typed MSW handlers (depends on T066)

**Checkpoint**: US5 — template consumption (apply + snapshot + record required steps) provable; enforcement remains feature 011's seam.

---

## Phase 8: User Story 6 — Attendees export the meeting to their own calendar (Priority: P3)

**Goal**: A standards-compliant `.ics` download for a scheduled meeting (single `VEVENT`) and a
recurring series (`RRULE` + `EXDATE` for skips + override `VEVENT`s with `RECURRENCE-ID`), carrying
title, UTC `DTSTART`/`DTEND`, duration, timezone (`VTIMEZONE`), and a role-appropriate join URL; a
cancelled meeting never exports as an active event.

**Independent Test** (spec): generate a `.ics` for a scheduled meeting and a recurring series and
confirm correct start/duration/timezone/recurrence + a join link, importing cleanly into a standard
calendar app.

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T068 [P] [US6] Integration test `apps/api/test/ics-export.spec.ts` (SC-010) — **US6-AS1**: `GET .../calendar.ics` for a scheduled meeting → `Content-Type: text/calendar`, one `VEVENT` with title, UTC `DTSTART`/`DTEND`, duration, and the role-appropriate join URL (`?role=` honored); **US6-AS2**: a recurring series → `RRULE` + `EXDATE` for `SKIPPED` occurrences + override `VEVENT`s carrying `RECURRENCE-ID`, with a `VTIMEZONE` block; **US6-AS3**: a cancelled meeting exports `STATUS:CANCELLED` (or empty) — never an active event; the single-occurrence `.ics` endpoint yields one `VEVENT` (`RECURRENCE-ID` if an override); 404 for unknown/not-visible (FR-032, FR-033)

### Backend implementation for User Story 6

- [X] T069 [US6] Create `apps/api/src/meetings/calendar.service.ts`: generate the `VCALENDAR`/`VEVENT` text from the stored RRULE string + occurrence overrides/skips via the `ics` library (or hand-assembled RFC 5545 — both pure JS, R8), emitting UTC `DTSTART`/`DTEND` + `VTIMEZONE`, the role-appropriate join URL, and `STATUS:CANCELLED` for cancelled meetings (never an active event); reuses `JoinLinkService` for the embedded URL (depends on T037, T049)
- [X] T070 [US6] Create `apps/api/src/meetings/calendar.controller.ts` per calendar.md: `GET /orgs/:orgId/meetings/:meetingId/calendar.ics` and `GET .../occurrences/:occurrenceId/calendar.ics` (`meeting:read`/`:read:any`; `?role=PARTICIPANT|HOST`, default PARTICIPANT; `text/calendar; charset=utf-8` body; 404 for unknown/not-visible); export is a read — not audited, except `joinlink.issued` if a new link is minted to satisfy it (depends on T069)

### API client regeneration (after US6 backend)

- [X] T071 [US6] Regenerate `@repo/api-client` (the `.ics` responses are typed as `text/calendar`, consumed via openapi-fetch `parseAs: 'text'`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T069, T070)

### Frontend for User Story 6 (after T071)

- [X] T072 [P] [US6] Web "Add to calendar" download on `apps/web/src/pages/meetings/detail.tsx` (extend): fetch the `.ics` via the generated client (`parseAs: 'text'`) and offer it as a download (role-appropriate link), for both single meeting and series; extend `apps/web/src/hooks/use-meetings.ts`/`msw.ts` with the calendar handler — bespoke fetch layers prohibited (Article XIX)
- [X] T073 [US6] Add US6 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and a component test `apps/web/src/pages/meetings/calendar-export.test.tsx`: the download action requests the `.ics` and a cancelled meeting offers no active-event export — via typed MSW handlers (depends on T072)

**Checkpoint**: US6 — `.ics` export for single + recurring meetings, cancelled-never-active, provable.

---

## Phase 9: User Story 7 — Reminder schedule is server-authoritative and fires on time (Priority: P3)

**Goal**: This feature owns the reminder schedule (which reminders exist + each due instant, computed
server-side) and fires an idempotent reminder-due signal at each due time through `NotificationPort`
(delivery is feature 016); exactly-once under retries/restarts/duplicate ticks; cancel/reschedule
recomputes or cancels pending reminders; past-at-config reminders are skipped; missed ticks are
handled per policy, never silently lost.

**Independent Test** (spec): schedule a meeting with reminders, advance the server clock to each due
time, confirm exactly one reminder-due signal per reminder per occurrence, and that cancelling cancels
pending reminders.

**Note**: the reminders schedule is created in the US2/US1 create paths already; this phase delivers
the firing seam, the read view, recompute/cancel, and the exactly-once proof.

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T074 [P] [US7] Integration test `apps/api/test/reminder-idempotency.spec.ts` (CRITICAL PATH, SC-009) — **US7-AS1**: a scheduled meeting gets reminders at the default offsets (24h+10m), each with `dueAt = occurrence.startsAt − offset` and `reminder.scheduled` audited; **US7-AS2**: running the `ReminderSweeper` tick **twice** fires each reminder exactly once (one `reminder.fired` audit + one `NotificationPort.reminderDue` call per reminder/occurrence) — guarded `PENDING → FIRED` transition; **US7-AS3**: cancelling/rescheduling before fire cancels/recomputes pending reminders so a cancelled occurrence fires none and a rescheduled one fires relative to the new start; **US7-AS4**: each occurrence of a series gets its own schedule; **US7-AS5**: a missed tick is fired late with `stale: true` (occurrence upcoming) or marked `SKIPPED` (occurrence passed), never lost; a reminder configured already-past at creation is inserted `SKIPPED`, not fired retroactively (FR-035..FR-038, R9)

### Backend implementation for User Story 7

- [X] T075 [US7] Create `apps/api/src/meetings/reminders.service.ts`: compute reminder rows for an occurrence from the configured offsets (`dueAt = startsAt − offsetMinutes` in UTC; past-at-config → inserted `SKIPPED`), `recompute(occurrence)` on reschedule (recompute `dueAt`, past-now → `SKIPPED`), and `cancelPending(occurrence|meeting)` on cancel/skip (→ `CANCELLED`); idempotent via `@@unique(occurrenceId, offsetMinutes, channel)`; emit `reminder.scheduled`/`reminder.skipped` audits. Wire `recompute`/`cancelPending` into the reschedule (T058) and cancel (T059) / occurrence + series (T038/T039) paths (depends on T024)
- [X] T076 [US7] Create the idempotent reminder firing sweeper `apps/api/src/meetings/reminder.sweeper.ts`: `@nestjs/schedule` cron (every minute), claim due `PENDING` rows (`WHERE state='PENDING' AND dueAt <= now() FOR UPDATE SKIP LOCKED`), transition each `PENDING → FIRED` via a guarded `updateMany(where state='PENDING')` (exactly-once under retries/restarts — SC-009), emit `NotificationPort.reminderDue(...)` (default `LoggingNotificationAdapter`, no send) + `reminder.fired` (with `stale: true` when fired late), apply the missed-tick policy (occurrence passed → `SKIPPED`+`reminder.skipped`), and log a per-run heartbeat (Article X — missed tick is P0); register in `MeetingsModule` (depends on T075, T018)
- [X] T077 [US7] Create the reminder read endpoint in `apps/api/src/meetings/reminders.controller.ts` per reminders.md: `GET /orgs/:orgId/meetings/:meetingId/reminders` (`meeting:read`/`:read:any`; `?occurrenceId=&state=`, cursor pagination; `ReminderDto` with offset/dueAt/channel/recipientScope/state/firedAt/stale) — no public reminder API; firing stays internal (depends on T075)

### API client regeneration (after US7 backend)

- [X] T078 [US7] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T077)

### Frontend for User Story 7 (after T078)

- [X] T079 [P] [US7] Web reminder schedule view on `apps/web/src/pages/meetings/detail.tsx` (extend): a read-only reminder list per occurrence (offset, due time in viewer-local zone, state) so the practitioner can confirm what will fire; extend `apps/web/src/hooks/use-meetings.ts`/`msw.ts` with the reminders handler. Add US7 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts`
- [X] T080 [US7] Web reminder component test `apps/web/src/pages/meetings/reminders.test.tsx`: the reminder list renders due times in viewer-local zone with correct states (pending/fired/cancelled/skipped) — via typed MSW handlers (depends on T079)

**Checkpoint**: US7 — server-authoritative, exactly-once reminder firing with a clean delivery seam (feature 016) provable.

---

## Phase 10: User Story 8 — Assistant schedules on behalf of a practitioner (Priority: P3)

**Goal**: An Assistant granted a live `MeetingDelegation` for a specific host can create/edit/cancel
meetings for that host — the meeting's host is the practitioner, the audit actor is the Assistant; an
Assistant without delegation is denied (`DELEGATION_REQUIRED`); Participants/Auditors are denied all
writes (Auditor write attempts recorded).

**Independent Test** (spec): grant an Assistant delegation for a host, have the Assistant create a
meeting for that host → meeting host is the practitioner, audit actor is the Assistant; an Assistant
without delegation is denied.

### Tests for User Story 8 (write FIRST — must fail before implementation)

- [X] T081 [P] [US8] Integration test `apps/api/test/role-delegation-matrix.spec.ts` (CRITICAL PATH, SC-011) — the full role×action matrix for meetings: each role's permitted create/edit/cancel succeeds; disallowed actions are denied with the **correct denial type** — role-lacks-permission → 403 `PERMISSION_DENIED` (Participant, Auditor) and role-permitted-but-no-delegation → 403 `DELEGATION_REQUIRED` (Assistant) — each with an `access.denied` audit; **US8-AS1**: Assistant with a live delegation creating for a host → 201 with `hostAccountId = host`, `createdByAccountId = assistant`, `meeting.created` actor = assistant; **US8-AS2**: Assistant without delegation → 403 `DELEGATION_REQUIRED` (audited — NOT `PERMISSION_DENIED`, since the Assistant role holds the write permission and the gate is the service-layer delegation check, R5); **US8-AS3**: delegated edit/cancel permitted within scope, audited with the Assistant as actor; **US8-AS4**: Participant/Client create/edit/cancel → 403 `PERMISSION_DENIED`, and an **Auditor** write attempt → 403 `PERMISSION_DENIED` **and recorded** (FR-026, FR-027, R5)
- [X] T082 [P] [US8] Integration test `apps/api/test/meeting-tenant-isolation.spec.ts` (CRITICAL PATH, SC-008) — two orgs seeded; every meeting list/lookup/occurrence/join-link/reminder/delegation/`.ics`-export/join surface returns 404/empty for foreign resources — cross-tenant ids indistinguishable from nonexistent across all six new tenant-owned models (FR-006, Article VII; also asserts a foreign `:orgId` → 404)
- [X] T083 [P] [US8] Integration test `apps/api/test/plan-limit-seam.spec.ts` (SC-012) — with a configured `PlanLimitsPort` test binding: a create exceeding `maxDurationMinutes` or `maxConcurrentActiveMeetings` → 403 `PLAN_LIMIT_EXCEEDED`; with the default `UnlimitedPlanLimitsAdapter` (no limit) creation proceeds (FR-039, C4)

### Backend implementation for User Story 8

- [X] T084 [US8] Create the delegations module surface in `apps/api/src/meetings/delegations.controller.ts` + `apps/api/src/meetings/delegations.service.ts` per delegations.md: `POST /orgs/:orgId/delegations` (`meeting:delegate:manage`, privileged → MFA-gated; both accounts must be ACTIVE org members else 404, host must hold a host-capable role, duplicate live grant idempotent; `delegation.granted` audited), `GET /orgs/:orgId/delegations` (`meeting:delegate:manage` or self-scoped read), `DELETE /orgs/:orgId/delegations/:delegationId` (revoke; 204; 409 if already revoked; `delegation.revoked` audited) (depends on T009, T016)
- [X] T085 [US8] Enforce delegation in the create/edit/cancel paths in `apps/api/src/meetings/meetings.service.ts`: the role-only guard admits the Assistant because the role holds `meeting:create/update/cancel` (T009) — this **service-layer** check is what enforces delegation. When the actor is an Assistant setting `hostAccountId` (or acting on a meeting whose host is not self), require a live `MeetingDelegation(host, assistant)` (absence → 403 `DELEGATION_REQUIRED`, audited as `access.denied`); on success set `hostAccountId = host`, `createdByAccountId = assistant`, and attribute the `meeting.*` audit actor to the Assistant. Participant has no meeting write permission (denied at the guard with `PERMISSION_DENIED`); Auditor likewise denied at the guard and recorded (`access.denied`). Note the two distinct denials: guard `PERMISSION_DENIED` (Participant/Auditor — role lacks the permission) vs. service `DELEGATION_REQUIRED` (Assistant — role permitted but no live delegation) (depends on T084, T024)

### API client regeneration (after US8 backend)

- [X] T086 [US8] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T084, T085)

### Frontend for User Story 8 (after T086) — `apps/admin` (org-wide administration, R14)

- [X] T087 [US8] Admin meetings data layer + org-wide meeting list: `apps/admin/src/hooks/use-meetings.ts` (TanStack Query over `@repo/api-client` only) and `apps/admin/src/pages/meetings/index.tsx` (org-wide meeting metadata list/detail using `meeting:read:any`, viewer-local times); extend `apps/admin/src/test/msw.ts` with typed meeting + delegation handlers
- [X] T088 [P] [US8] Admin delegations page `apps/admin/src/pages/delegations/index.tsx`: grant (host + assistant pickers honoring host-capable roles), list with filters + pagination, revoke with confirm; typed 403 (`PERMISSION_DENIED`/`MFA_ENROLLMENT_REQUIRED`) and 409/404 states (depends on T087)
- [X] T089 [US8] Wire admin meeting + delegation routes in `apps/admin/src/app.tsx`, surface meeting events in the existing audit explorer (`apps/admin/src/pages/audit/index.tsx` already renders the catalog — confirm new meeting actions display), and add US8 i18n keys to `apps/admin/src/locales/en.ts`/`hi.ts` (depends on T087, T088)
- [X] T090 [US8] Admin component tests `apps/admin/src/pages/delegations/delegations.test.tsx` (grant/list/revoke, MFA-gate 403 rendered as enrollment prompt, denied states) and a meeting-list render test in `apps/admin/src/pages/meetings/meetings.test.tsx` — via typed MSW handlers (depends on T089)

**Checkpoint**: All eight user stories independently functional — delegation, tenant isolation, and the plan-limit seam proven by the critical-path suites.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Audit-catalog completeness, i18n/a11y completeness, the deferred-dependency closure note,
the quickstart walkthrough, and the final full gate.

- [X] T091 [P] Meeting audit-catalog completeness test `apps/api/test/meeting-audit-catalog.spec.ts`: assert every action string in `MEETING_ACTIONS` (packages/shared/src/audit.ts) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/meeting-events.ts`), guaranteeing SC-007 has no silent gaps as the feature grows (depends on T016 + all backend phases)
- [X] T092 [P] Verify the deferred-dependency seam is recorded and testable: add a focused note/test asserting meeting events flow through the existing `AuditRecorder` into the 009-shaped `AuditEvent` table (the recorded Article XIV exception) so feature 009 only hardens storage — when 009 lands it adds the verification test that meeting events flow through the hardened store (plan "Deferred dependencies" row; no new behavior, documents the closure point)
- [X] T093 [P] i18n completeness pass: every new screen string resolved from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; constitution cross-cutting); date/time rendered in the viewer's local zone everywhere (R2); participant-facing labels default to the tele-therapy vocabulary (Article II + MVP-vertical standing decision) while the six underlying roles stay invariant
- [X] T094 [P] WCAG 2.2 AA review + fixes on participant-facing surfaces — `apps/web/src/pages/join/index.tsx` (meeting join states) and the scheduler create/detail pages: labels, focus management, error/live-region announcements, contrast, keyboard-only completion (constitution cross-cutting acceptance criterion)
- [X] T095 Final client regeneration + drift check: `pnpm --filter @repo/api-client generate`; commit the final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify the web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on all backend phases)
- [ ] T096 [P] Execute the full `specs/002-meetings-scheduling/quickstart.md` walkthrough against the dev stack (US1–US8 curl flows + the DST/idempotency/`.ics` checks) and check off its expected outcomes; SC-001/SC-002 journey timings (instant + link < 30 s, scheduled < 90 s, recurring series < 2 min) observed manually here (not CI-automatable)
  - **DEFERRED (autonomous run)**: this task is an explicitly "not CI-automatable" manual walkthrough requiring a human to observe interactive journey timings against a live dev stack. The equivalent contract behaviour is covered by the automated integration suites (37 API spec files, 187 tests) and the SC-003/004/005/006/009 critical-path suites; the frontend equivalents are exercised by the web/admin component tests against the typed MSW layer. Left unchecked for a human pass; no in-scope automated coverage is skipped.
- [X] T097 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (deps) and T002/T003 (env) can start immediately;
  T003 should land before any service reads the new env.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T004 → T005 → T006 → T007 → T008 (database); T009/T010/T011 → T012 → T013 (shared); T014, T015,
  T016 → T016b (api foundation, T016 and T016b both need T010; T016b is sequential — it edits the
  single recorder file and must land before any meeting audit event is emitted); T017–T020 (ports,
  independent — all [P]).
- **US2 (Phase 3)**: after Foundational. **First story** — instant + scheduled is the build
  prerequisite (tasks note); everything else reuses its `Meeting`/`MeetingOccurrence`/`JoinLink`/
  reminder machinery.
- **US1 (Phase 4)**: after US2 (recurrence composes on the create path + reuses occurrence/link/
  reminder code). Critical-path DST + single-vs-series suites here.
- **US3 (Phase 5)**: after US2 (needs meetings + the issued links to join against). Reuses the
  feature-001 guest flow. Independent of US1 — may run in parallel with Phase 4.
- **US4 (Phase 6)**: after US2 (cancel/reschedule act on created meetings); occurrence-level cancel
  reuses US1's occurrence service if recurring — sequence after US1 for the recurring paths, but the
  non-recurring cancel/reschedule needs only US2. Reminder cancel/recompute calls the US7 reminders
  service (T075) — implement T075 before wiring T059's reminder cancellation, or stub then wire.
- **US5 (Phase 7)**: after US2 (extends the create path via `MeetingTemplatePort`).
- **US6 (Phase 8)**: after US1 (series `.ics` needs the RRULE + overrides) and US3 (embeds a join
  link); non-recurring `.ics` needs only US2 + US3.
- **US7 (Phase 9)**: after US2 (reminders are created in the create path); recompute/cancel wiring
  touches US4/US1 paths — land the reminders service (T075) and wire it where reminders are
  created/cancelled/recomputed.
- **US8 (Phase 10)**: after US2 (delegation gates create/edit/cancel) and the shared RBAC/audit
  extensions (T009/T016). The tenant-isolation + role-matrix + plan-limit suites assert across all
  prior surfaces, so they are richest sequenced last among stories.
- **Polish (Phase 11)**: after all desired stories; T097 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration →
frontend pages ([P]) → route/i18n wiring → frontend tests. Backend always precedes client
regeneration; client regeneration always precedes frontend (binding rule, Articles XI/XIX).

### Critical path (plan Constitution Check XV + Phase 2 preview)

Foundational (T004–T020) → join-link scope/privilege (T047) → cancellation-invalidates-links (T056)
→ DST/recurrence (T034) + single-vs-series (T035) → reminder exactly-once (T074) → tenant isolation
(T082) → role/delegation matrix (T081). These carry required tests and must never be deferred.

---

## Parallel Examples

```text
# Phase 2, after T006 (migration) + T012 (shared barrel) land — independent foundational tracks:
Track A: T007 → T008                 (tenant client registration + test, packages/database)
Track B: T013                        (shared rbac matrix test)
Track C: T014, T015, T016 → T016b    (token purposes / error codes / meeting audit constructors;
                                      T016b widens the runtime recorder allowlist after T016, sequential)
Track D: T017, T018, T019, T020      (the four ports + default adapters — all different files)

# Phase 3 (US2): both API suites in parallel, before any implementation:
T021 us2-instant-scheduled.spec.ts | T022 meeting-audit-completeness.spec.ts

# After T027 (client regen), US2 web pages in parallel:
T029 meetings/index.tsx | T030 meetings/create.tsx | T031 meetings/detail.tsx

# Phase 4 (US1): both critical-path suites in parallel:
T034 us1-recurrence-dst.spec.ts | T035 single-vs-series-edit.spec.ts

# Phase 10 (US8): the three cross-cutting critical suites in parallel:
T081 role-delegation-matrix | T082 meeting-tenant-isolation | T083 plan-limit-seam

# Story-level parallelism after US2 completes (if capacity allows):
Developer A: Phase 4 (US1) | Developer B: Phase 5 (US3) | Developer C: Phase 7 (US5)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): additive schema + migration, tenant registration, shared
   RBAC/audit/brand extensions, token purposes + error codes + meeting audit constructors, and the
   four deferred-dependency ports with safe defaults — nothing downstream works without it.
2. **MVP increment = US2** (Phase 3): instant + scheduled meetings with host/participant links and
   per-attendee local time — the minimum a practitioner needs to meet a client today. Stop, run
   T021–T022 + the quickstart US2 flow, validate.
3. **Headline value = US1** (Phase 4): recurrence with DST correctness and single-vs-series edits —
   the central tele-therapy workflow; the SC-003/SC-004 critical-path suites convert it to proof.
4. **Complete P1 with US3** (Phase 5): low-friction scoped join via the 001 guest model
   (SC-005). Then the P2 stories US4 (cancellation safety) → US5 (template consumption), then the
   P3 stories US6 (`.ics`) → US7 (server-authoritative reminders) → US8 (delegation), then Polish.
   Each checkpoint is independently deliverable; the audit trail accumulates from Phase 3 onward
   because the recorder + meeting constructors ship in Foundational.
5. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T097 is the final full-gate run.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (weekly series → 8 occurrences, UTC + tz, audited) | T034 |
| US1-AS2 (DST preserves wall-clock, instant shifts) | T034 |
| US1-AS3 (single-occurrence edit changes only that one) | T035 |
| US1-AS4 (series edit → future non-overridden; overrides preserved) | T035 |
| US1-AS5 (series cancel → future cancelled + links invalidated, past retained) | T056 (cancel mechanics), T035 (series scope) |
| US1-AS6 (skip a single occurrence) | T035 |
| US2-AS1 (instant → STARTED + links + audited) | T021 |
| US2-AS2 (scheduled → UTC + tz stored) | T021 |
| US2-AS3 (before window → not-yet-started, not admitted) | T048 |
| US2-AS4 (within window → proceeds to admission/host) | T047, T048 |
| US2-AS5 (start shown in attendee's local tz) | T021 (server contract), T033/T029 (display) |
| US2-AS6 (ended meeting → entry refused) | T048 |
| US3-AS1 (participant join, display name only, no account) | T047 |
| US3-AS2 (participant identity has zero host capability) | T047 |
| US3-AS3 (host link grants host privileges) | T047 |
| US3-AS4 (link scoped to its meeting/occurrence) | T047 |
| US3-AS5 (expired/revoked link → no usable identity) | T047 |
| US3-AS6 (per-occurrence link admits only its occurrence) | T047 |
| US4-AS1 (cancel invalidates all links immediately + audited) | T056 |
| US4-AS2 (stale link after cancel → refused) | T056 |
| US4-AS3 (reschedule keeps links valid, new local time) | T057 |
| US4-AS4 (create/reschedule/cancel/revoke audited w/ correlation) | T057, T022, T056 |
| US4-AS5 (act on incompatible state → 409, no change) | T056 |
| US5-AS1 (create from template applies + records defaults) | T063 |
| US5-AS2 (traceable to template + snapshot; edits don't rewrite) | T063 |
| US5-AS3 (no template → plain org defaults) | T063 |
| US5-AS4 (required steps recorded, not skipped) | T063 |
| US6-AS1 (scheduled meeting `.ics` with join URL) | T068 |
| US6-AS2 (series `.ics` with RRULE + EXDATE + overrides) | T068 |
| US6-AS3 (cancelled never exports as active event) | T068 |
| US6-AS4 (imports in attendee's local zone) | T068 (UTC + VTIMEZONE), T096 (manual import) |
| US7-AS1 (reminder schedule exists at due times, audited) | T074 |
| US7-AS2 (idempotent firing, exactly once) | T074 |
| US7-AS3 (cancel/reschedule recomputes/cancels reminders) | T074 |
| US7-AS4 (each occurrence gets its own schedule) | T074 |
| US7-AS5 (missed tick fired late/skipped, never lost) | T074 |
| US8-AS1 (delegated create → host = practitioner, actor = assistant) | T081 |
| US8-AS2 (no delegation → DELEGATION_REQUIRED, audited) | T081 |
| US8-AS3 (delegated edit/cancel within scope, audited) | T081 |
| US8-AS4 (Participant/Auditor writes denied; Auditor recorded) | T081 |
| SC-007 (audit completeness, no gaps under concurrency) | T022, T091 |
| SC-008 (zero cross-org exposure across all surfaces) | T082 |
| SC-011 (role/delegation matrix holds) | T081 |
| SC-012 (plan-limit seam: configured refuses, unconfigured proceeds) | T083 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Polish carry no story label (per the checklist format).
- Every user story is independently completable and testable; API test tasks are written first and must fail before implementation (Article XV; auth/scheduling/admission-adjacent paths are highest-coverage critical paths).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles XIX/XX).
- Deferred dependencies (009 audit hardening, 011 templates, 012 consent, 013 attendance, 015 plan limits, 016 reminder delivery, V2 calendar sync) are consumed via ports with safe defaults and recorded in plan.md "Deferred dependencies" — replaced, not rebuilt, when their owning feature lands.
- Standing decisions recorded: RRULE via `rrule`; UTC + IANA tz storage; per-occurrence materialization + single-vs-series edits; signed scoped expiring join tokens (001 pattern, DB-authoritative); `.ics` export at MVP with `CalendarSyncPort` declared for V2; reminder scheduling here / delivery in 016; `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweepers.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
