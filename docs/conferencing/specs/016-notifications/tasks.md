# Tasks: Notifications & Reminders (016)

**Input**: Design documents from `D:\FWInfotech\VideoMeet\specs\016-notifications\`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md (all present)

**Tests**: REQUIRED. Constitution Article XV makes acceptance + negative coverage mandatory; the
plan's Constitution Check (Article XV row) and spec Success Criteria SC-001…SC-011 demand dedicated
suites (exactly-once dedupe, tenant isolation, authorization matrix, audit completeness, webhook
idempotency, locale fallback, NO-LIVE-SEND). Every acceptance criterion has an explicit test task.

**Organization**: Tasks are grouped by user story (US1…US7) in priority order, each an
independently testable increment. Build order is STRICT: backend (schema → shared → module →
adapters/seams) → contract regeneration (`@repo/api-client`) → frontend.

## Format: `[ID] [P?] [Story] Description with absolute file path`

- **[P]**: parallelizable — different file, no dependency on an incomplete task in the same phase.
- **[Story]**: US1…US7 for user-story phases; no label for Setup / Foundational / Polish.
- Paths are absolute (subagent cwd resets between bash calls).

## Conventions captured from the codebase (do not rediscover)

- Cross-module port rebinding uses the proven `useExisting` / cross-module pattern: the
  seam-OWNING module imports `NotificationsModule` and repoints ONLY the binding
  (`{ provide: <PORT_SYMBOL>, useExisting: <RealAdapter> }`); each port INTERFACE and each
  consuming feature's enforcement stays UNCHANGED (the 014 `AdminRetentionModule` / 015
  `BillingModule` precedent — `apps/api/src/billing/billing.module.ts`).
- `NotificationsModule` imports ONLY `RbacModule` + `AuthModule` + `AuditModule` + `EmailModule`
  so the import graph (consumer → `NotificationsModule`) stays acyclic.
- Audit actions MUST be registered in the recorder allowlist or the in-tx write throws "Unknown
  audit action" (`packages/shared/src/audit.ts` `BILLING_ACTIONS` precedent at line ~458).
- The provider webhook mirrors `apps/api/src/billing/webhooks.controller.ts`: `@Public()` + HMAC
  signature over canonical re-serialization + **Zod** validation before any business logic.
- Email transport is the existing `EMAIL_PORT` (`apps/api/src/email/email.port.ts`) — extend it
  with ONE generic `sendRendered` method; the dev mailbox captures metadata only (no body in logs).
- Reminder lead-time config is the EXISTING `OrgMeetingDefaults.reminderOffsetsMinutes` column
  (one source of truth with 002's schedule) — NOT a new table.
- Admin frontend hooks consume `@repo/api-client` ONLY (`apps/admin/src/hooks/use-retention.ts`
  precedent); routes register in `apps/admin/src/app.tsx`; nav links in
  `apps/admin/src/components/admin-shell.tsx`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm environment + scaffold the feature folder so all later phases have a home.

- [X] T001 Confirm dev Postgres reachable and `DATABASE_URL` set: `docker start videomeet-pg`; set `$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"` (PowerShell). Verify with `pnpm --filter @repo/database exec prisma migrate status`.
- [X] T002 [P] Create the backend module directory tree `D:\FWInfotech\VideoMeet\apps\api\src\notifications\` with subfolders `adapters\`, `ports\`, `dto\` (empty for now; files added in later phases) per plan.md Project Structure.
- [X] T003 [P] Create the admin feature directory `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\` (empty; files added in the frontend phase).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, shared enums/RBAC/audit, env, error codes, built-in templates, the dedupe-key
builder, the core delivery service, the new/extended ports, and the module composition — everything
EVERY user story depends on. No user-story delivery flow can run until this phase is complete.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Data model & migration (data-model.md §1–§3)

- [X] T004 Edit `D:\FWInfotech\VideoMeet\packages\database\prisma\schema.prisma` (additive): add enums `NotificationChannel` (EMAIL, SMS, PUSH), `NotificationKind` (the 13 kinds in data-model §1), `NotificationDeliveryStatus` (RENDERED, SENT, DEDUPED, SUPPRESSED, DELIVERED, BOUNCED, FAILED); add `NOTIFICATION_LOG` value to the existing `RetentionDataClass` enum.
- [X] T005 Edit `D:\FWInfotech\VideoMeet\packages\database\prisma\schema.prisma` (additive): add models `NotificationTemplate` (data-model §2 — `@@unique([organizationId, kind, state, locale])`, `@@index([organizationId, kind])`) and `NotificationLog` (data-model §3 — `dedupeKey String @unique`, indexes `[organizationId, kind, createdAt]`, `[organizationId, status]`, `[providerMessageId]`); add the back-relations on `Organization` (`notificationTemplates`, `notificationLogs`).
- [X] T006 Generate the additive migration: `pnpm --filter @repo/database migrate:dev -- --name notifications` (creates `D:\FWInfotech\VideoMeet\packages\database\prisma\migrations\20260612100000_notifications\migration.sql`). Confirm it is additive only (no DROP/ALTER on existing models) via `prisma migrate status`. Regenerate the Prisma client (`postinstall` / `pnpm --filter @repo/database generate`).

### Shared package additions (data-model §6–§7)

- [X] T007 [P] Edit `D:\FWInfotech\VideoMeet\packages\shared\src\audit.ts` (additive): add `NOTIFICATION_ACTIONS = ['notification.sent','notification.suppressed','notification.invalidated','notification.bounced','notification.template_updated','notification.lead_time_updated']`, export `NotificationAction`, and add the union member to the `AuditEventInput.action` type (the `BILLING_ACTIONS` precedent at line ~458).
- [X] T008 [P] Edit `D:\FWInfotech\VideoMeet\packages\shared\src\rbac.ts` (additive): add permissions `notification:read` (OWNER, ADMIN, AUDITOR) and `notification:manage` (OWNER, ADMIN only); add `notification:manage` to `MUTATING_PERMISSIONS` AND `PRIVILEGED_PERMISSIONS` (MFA-gated, the `retention:manage` precedent). AUDITOR holds `notification:read` ONLY.
- [X] T009 Register `NOTIFICATION_ACTIONS` in the API audit recorder allowlist (`KNOWN_ACTIONS`) — the allowlist is the explicit `Set` in `D:\FWInfotech\VideoMeet\apps\api\src\audit\audit-recorder.service.ts` (~line 28) that manually spreads each feature's catalog (`...BILLING_ACTIONS`, `...ATTENDANCE_ACTIONS`, …; it does NOT auto-derive from the shared package), so import `NOTIFICATION_ACTIONS` from `@repo/shared` and add `...NOTIFICATION_ACTIONS` to that Set, otherwise an in-tx `notification.*` write throws "Unknown audit action" (line ~114). Depends on T007.

### Env & error codes (research.md env table; contracts README error table)

- [X] T010 [P] Edit `D:\FWInfotech\VideoMeet\apps\api\src\config\env.ts` (Zod schema, additive): add `NOTIFICATION_LIVE_SEND` (bool, default false), `JOIN_NOW_THRESHOLD_MIN` (int, default 15), `WAITING_COALESCE_WINDOW_SEC` (int, default 120), `NOTIFICATION_WEBHOOK_SECRET` (string, test default), `NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS` (int, default 365). Mirror the additions in `D:\FWInfotech\VideoMeet\apps\api\.env.example`.
- [X] T011 [P] Edit `D:\FWInfotech\VideoMeet\apps\api\src\common\error-codes.ts` (additive): add `NOTIFICATION_TEMPLATE_INVALID` (422), `NOTIFICATION_NOT_FOUND` (404), `INVALID_LEAD_TIME` (422). Confirm `WEBHOOK_VALIDATION_FAILED` (400) and `WEBHOOK_STALE_EVENT` (409) already exist (reused from 015); add only if missing.

### Built-in templates, dedupe key, kind classification (research R3/R4/R12)

- [X] T012 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\builtin-templates.ts`: the safe built-in default subject+body (en + hi) for EVERY `NotificationKind`/state (MEETING_REMINDER has STARTING_SOON + JOIN_NOW; all others DEFAULT); the bounded placeholder set (`participantName`, `meetingTitle`, `startTime`, `joinUrl`, `organizationName`, `newStartTime`, `hostName`, `certificateUrl`); each kind's `optional|required` classification (R12); and the per-vertical recommended lead-time table (presentation only). Guarantees FR-015/SC-005 (never unrenderable).
- [X] T013 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-dedupe.ts`: a PURE deterministic dedupe-key builder `{organizationId}:{kind}:{sourceRef}:{recipientRef}[:{offsetMinutes}]` (offset only for reminders; someone-waiting `sourceRef` carries the `meeting:{id}:bucket:{floor(arrivedAt/windowSec)}` coalescing bucket per R5). No I/O — unit-testable.
- [X] T014 [P] Unit test `D:\FWInfotech\VideoMeet\apps\api\test\notifications-dedupe.spec.ts`: the key is deterministic for identical inputs, distinct per offset, and coalesces same-window waiting arrivals into one bucket (R5); covers SC-002 key-stability premise. Depends on T013.

### New/extended delivery ports & email port (research R7/R11; plan "Owned seams")

- [X] T015 [P] Edit `D:\FWInfotech\VideoMeet\apps\api\src\meetings\notification.port.ts` (ADDITIVE): add `meetingCancelled(intent)` and `meetingRescheduled(intent)` methods + their intent interfaces to `NotificationPort`; give `LoggingNotificationAdapter` matching no-op implementations (backward-compatible default). Do NOT change the existing `reminderDue` signature.
- [X] T016 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\recording\recording-notification.port.ts`: NEW seam `RECORDING_NOTIFICATION_PORT` + `RecordingNotificationPort.recordingStarted(intent)` + a default `LoggingRecordingNotificationAdapter` (logs, sends nothing) — mirrors the 003 lobby-notification port file structure.
- [X] T017 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\attendance\certificate-notification.port.ts`: NEW seam `CERTIFICATE_NOTIFICATION_PORT` + `CertificateNotificationPort.certificateReady(intent)` and `sessionFollowUp(intent)` (no-show + feedback) + a default `LoggingCertificateNotificationAdapter`.
- [X] T018 [P] Edit `D:\FWInfotech\VideoMeet\apps\api\src\email\email.port.ts` and the adapters (ADDITIVE, R11): add `sendRendered(to, { subject, body, locale })` to `EmailPort`; implement it in `D:\FWInfotech\VideoMeet\apps\api\src\email\dev-mailbox.adapter.ts` (capture in memory, metadata-only log) and `D:\FWInfotech\VideoMeet\apps\api\src\email\smtp.adapter.ts` (no-live-send stub). Identity methods untouched.

### Consumed-seam ports (build-order forward deps — research R6/R12; plan Deferred deps)

- [X] T019 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\ports\recipient-locale.port.ts`: `RecipientLocalePort` + safe-default adapter resolving to org-default/English (no per-account locale column today; 001/014 repoints later). FR-005.
- [X] T020 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\ports\communication-preference.port.ts`: `CommunicationPreferencePort` + safe-default adapter (no preference recorded → allow; optional-kind suppression path wired). FR-028 (012 owns capture later).
- [X] T021 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\ports\notification-branding.port.ts`: `NotificationBrandingPort` + safe-default adapter (plain VideoMeet shell, org name only; 017 repoints later).

### Audit-event constructors & render service (data-model §6; research R3)

- [X] T022 [P] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-events.ts`: typed constructors for the six `notification.*` audit events, bodies carrying ids/kind/reason/before-after ONLY (never the recipient address or rendered body — PII-minimized). Depends on T007.
- [X] T023 Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-render.service.ts`: template resolution (org row for recipient locale → built-in for locale → built-in English, R3) + bounded-placeholder fill + reminder-state selection by offset vs `JOIN_NOW_THRESHOLD_MIN`. Depends on T012, T019.

### Core delivery service & module composition (the dedupe/exactly-once heart — R4)

- [X] T024 Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-delivery.service.ts`: `deliver(...)` = resolve recipients/locale → comm-preference gate (suppress optional / honor required) → render → **guarded insert** keyed by `dedupeKey` (on Prisma `P2002` → de-duplicated no-op, the existing row IS the idempotency record) → "send" via `EMAIL_PORT.sendRendered` (NO-LIVE-SEND) → notable-audit. PII-minimized recipientRef (sha256 trunc) + display name. Depends on T013, T022, T023, T020, T018.
- [X] T025 Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notifications.module.ts`: provide `NotificationDelivery`, render service, the five delivery adapters (added per-story below), the three consumed-seam ports, and the template/lead-time/log/webhook services+controllers (added per-story). Imports ONLY `RbacModule` + `AuthModule` + `AuditModule` + `EmailModule`. EXPORTS the real adapter classes + port symbols for cross-module rebinding. Register in `D:\FWInfotech\VideoMeet\apps\api\src\app.module.ts`. Depends on T024.

**Checkpoint**: Schema migrated, client regenerated, shared catalogs registered, env + error codes
added, the dedupe-key builder + render + delivery core + module skeleton compile (`pnpm --filter
@repo/api typecheck`). User-story flows can now be wired.

---

## Phase 3: User Story 1 - Reliable, localized, never-duplicated reminder (Priority: P1) 🎯 MVP

**Goal**: A reminder is rendered from the org template (or built-in default) in the recipient's
locale, delivered exactly once per (occurrence, recipient, lead-time-offset), with the right state
(STARTING_SOON vs JOIN_NOW), and re-firing produces no second send.

**Independent Test**: Drive 002's reminder-due intent for an occurrence with a configured lead time
for an en- and a hi-locale recipient; assert one localized delivery-log row each; re-fire/restart →
de-duplicated no-op (same key); 24h offset → STARTING_SOON, near-start offset → JOIN_NOW; unset org
template → built-in default; NO-LIVE-SEND (rendered + persisted, nothing transmitted).

### Implementation for User Story 1

- [X] T026 [US1] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\email-notification.adapter.ts`: implement `NotificationPort.reminderDue` — resolve recipient scope (ALL/HOST/PARTICIPANTS) from the meeting/occurrence, select state from `offsetMinutes`, funnel each recipient through `NotificationDelivery.deliver(...)`. (Cancel/reschedule methods added in US4.) Depends on T024.
- [X] T027 [US1] Rebind 002's `NOTIFICATION_PORT` to the real adapter: in `D:\FWInfotech\VideoMeet\apps\api\src\meetings\meetings.module.ts` import `NotificationsModule` and add `{ provide: NOTIFICATION_PORT, useExisting: EmailNotificationAdapter }` (the `reminder.fired` audit stays in 002's sweeper, unchanged). Depends on T026, T025.
- [X] T028 [US1] Wire the recipient PII-redaction in operational logs for the reminder path: confirm `NotificationDelivery` logs only `{ notificationLogId, kind, channel, status, correlationId }` (no clear email/name) per R8/FR-006. (Shared with US6 SC-006 test.)

### Tests for User Story 1

- [X] T029 [P] [US1] `D:\FWInfotech\VideoMeet\apps\api\test\us1-reminder-delivery.spec.ts`: AC1 hi-locale recipient gets one reminder rendered from the org Hindi template; AC3 two lead times → two reminders, earlier STARTING_SOON + near-start JOIN_NOW; AC4 unconfigured org → built-in default; AC5 recipient scope ALL/HOST/PARTICIPANTS reaches exactly that scope; AC6 NO-LIVE-SEND (delivery-log row with channel EMAIL + locale + dedupeKey + status, nothing transmitted) — verify via dev mailbox.
- [X] T030 [P] [US1] `D:\FWInfotech\VideoMeet\apps\api\test\us1-reminder-dedupe-idempotency.spec.ts`: AC2 re-firing the same intent (re-fired tick / simulated restart / duplicate) produces NO second send — same deterministic `dedupeKey`, recorded as a de-duplicated no-op (SC-001 zero duplicates, SC-002 0% on the reminder path).

**Checkpoint**: US1 fully functional and independently testable — the MVP exactly-once reminder
critical path. All later stories reuse this delivery/dedupe machinery.

---

## Phase 4: User Story 2 - Host promptly alerted (out-of-app) when someone is waiting (Priority: P1)

**Goal**: The meeting's host gets a prompt out-of-app "someone is waiting" alert; repeated arrivals
within the coalescing window do not spam; tenant-isolated.

**Independent Test**: Drive 003's someone-waiting signal for a host's meeting → host (host scope,
host's org) gets one alert; a second arrival within `WAITING_COALESCE_WINDOW_SEC` → no second alert
(coalesced, same bucket key); org-B host never alerted for org-A meeting; delivery is prompt
(event-driven) and carries the correlation id.

### Implementation for User Story 2

- [X] T031 [US2] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\lobby-notification.adapter.ts`: implement `LobbyNotificationPort.someoneWaiting` — resolve the host recipient, build the coalescing-bucket `sourceRef` (R5), deliver one `SOMEONE_WAITING` alert via `NotificationDelivery`. Depends on T024.
- [X] T032 [US2] Rebind 003's `LOBBY_NOTIFICATION_PORT` to the real adapter in `D:\FWInfotech\VideoMeet\apps\api\src\lobby\lobby.module.ts` (`useExisting: LobbyNotificationAdapter`); interface unchanged, the in-app real-time queue untouched. Depends on T031, T025.

### Tests for User Story 2

- [X] T033 [P] [US2] `D:\FWInfotech\VideoMeet\apps\api\test\us2-someone-waiting-alert.spec.ts`: AC1 host gets one alert in the host's locale (NO-LIVE-SEND, recorded); AC2 second arrival / re-fired signal within the coalescing window → no second alert (de-duplicated no-op, SC-003); AC3 cross-tenant isolation (org-A host never alerted for org-B); AC4 delivery is prompt (no scheduled delay) and records the correlation id.

**Checkpoint**: US1 + US2 both work independently — both scheduled and event-driven MVP delivery
proven through one dedupe path.

---

## Phase 5: User Story 3 - Admin authors localized templates + configures lead-times (Priority: P1)

**Goal**: Owner/Admin authors per-(kind,state,locale) subject/body (en + hi) and the org lead-time
set; renders use the authored template; non-admins denied; tenant-isolated; unset locale → built-in.

**Independent Test**: As Admin, author an en + hi reminder template and a custom lead-time set →
subsequent render uses it; non-admin/auditor PUT → 403 recorded; org A cannot read/modify org B;
unauthored hi variant falls back to the built-in Hindi default.

### Implementation for User Story 3 — templates (contracts/templates.md)

- [X] T034 [P] [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\dto\notification-template.dto.ts`: `UpdateNotificationTemplateDto` (subject, body — length-bounded, class-validator), `NotificationTemplateDto`, `NotificationTemplateListDto` (`source: ORG|DEFAULT`), with `@ApiProperty({ type: ... })` (explicit types — tsx emits no decorator metadata).
- [X] T035 [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-template.service.ts`: list (org overrides + built-in where absent), get-one (resolved), upsert (validate state-for-kind, locale ∈ {en,hi}, bounded placeholders → else 422 `NOTIFICATION_TEMPLATE_INVALID`), delete (revert to default, idempotent) — all org-scoped via `TenantPrismaService`; audit `notification.template_updated` IN THE SAME TRANSACTION. Depends on T012, T022.
- [X] T036 [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-template.controller.ts`: `@OrgScoped()` `/orgs/{orgId}/notifications/templates` — GET list, GET `/{kind}/{state}/{locale}`, PUT (`notification:manage`, MFA-gated), DELETE (`notification:manage`); GET on `notification:read`. `@nestjs/swagger` decorators. Register in `NotificationsModule`. Depends on T035.

### Implementation for User Story 3 — lead-times (contracts/lead-times.md)

- [X] T037 [P] [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\dto\notification-lead-time.dto.ts`: `UpdateReminderLeadTimeDto` (`offsetsMinutes` int[], each positive within bounds, deduped, max count), `ReminderLeadTimeDto` (offsets, source, verticalDefaultMinutes, bounds).
- [X] T038 [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-lead-time.service.ts`: GET reads `OrgMeetingDefaults.reminderOffsetsMinutes` (+ vertical default from env/builtin); PUT validates bounds/dedupe/count → else 422 `INVALID_LEAD_TIME`, writes that SAME column (one source of truth with 002), audits `notification.lead_time_updated` in-tx (old/new offsets). Depends on T012, T022.
- [X] T039 [US3] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-lead-time.controller.ts`: `@OrgScoped()` `/orgs/{orgId}/notifications/lead-times` GET (`notification:read`) + PUT (`notification:manage`, MFA-gated). Register in `NotificationsModule`. Depends on T038.

### Tests for User Story 3

- [X] T040 [P] [US3] `D:\FWInfotech\VideoMeet\apps\api\test\us3-template-authoring.spec.ts`: AC1 authored en/hi template drives a subsequent render in the recipient locale; AC2 lead-time set becomes the org effective layer (most-specific-wins; due-instant stays 002's); AC3 non-admin (host/auditor/participant) PUT/DELETE → 403, denial recorded; AC4 tenant isolation (org A cannot read/modify org B); AC5 unauthored hi variant → built-in Hindi default (SC-005, SC-008).

**Checkpoint**: US1–US3 = the MVP slice (email reminders + waiting-host alert + admin authoring,
all idempotent — the prompt-pack tasks-note MVP).

---

## Phase 6: User Story 4 - Cancel/reschedule invalidates stale reminders + notifies (Priority: P1, V1)

**Goal**: Cancelling stops pending reminders firing and delivers a cancellation notice; rescheduling
invalidates old-time reminders and delivers a reschedule notice with the new time; both idempotent.

**Independent Test**: Schedule an occurrence with a pending reminder; cancel → pending reminder
never fires + cancellation notice delivered; cancel twice → no second notice; reschedule → old-time
reminder invalidated + reschedule notice (new time, recipient locale); new-time reminders deliver
normally; an already-fired reminder is not unsent but the cancellation notice still goes out.

### Implementation for User Story 4

- [X] T041 [US4] Extend `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\email-notification.adapter.ts`: implement `meetingCancelled` (deliver `MEETING_CANCELLED`, audit `notification.invalidated` for the suppressed notice side) and `meetingRescheduled` (deliver `MEETING_RESCHEDULED` carrying `{{newStartTime}}`), each dedupe-keyed (cancel twice → one notice). Depends on T015, T026.
- [X] T042 [US4] Wire the fire-points in 002: in `D:\FWInfotech\VideoMeet\apps\api\src\meetings\` call `notificationPort.meetingCancelled(...)` from `MeetingsService.cancel()` (after `reminders.cancelPendingForMeeting`) and `meetingRescheduled(...)` from `MeetingsService.reschedule()` (after `reminders.recompute`). The schedule invalidation stays 002's; only the notice delivery is added. Depends on T041.

### Tests for User Story 4

- [X] T043 [P] [US4] `D:\FWInfotech\VideoMeet\apps\api\test\us4-cancel-reschedule-notices.spec.ts`: AC1 cancel → pending reminder invalidated (never fires) + cancellation notice delivered; AC2 cancel twice → no second notice (idempotent); AC3 reschedule → old-time reminder invalidated + reschedule notice with new time in recipient locale; AC4 002-recomputed new-time reminders deliver normally + de-duplicated; AC5 already-delivered reminder is not unsent but cancellation notice still delivers (SC-004).

**Checkpoint**: US1–US4 = full P1 set.

---

## Phase 7: User Story 5 - Recording-started / no-show follow-up / feedback request (Priority: P2)

**Goal**: One "recording started" alert per participant per start; one no-show follow-up per
absent participant; one feedback request per participant — each de-duplicated, in locale.

**Independent Test**: Drive 008's recording-started → one alert each (re-fired start → no dup);
drive 013 finalize with a no-show → one follow-up to that participant only (present → none); drive
the post-session feedback path → one request per (occurrence, recipient).

### Implementation for User Story 5

- [X] T044 [P] [US5] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\recording-notification.adapter.ts`: implement `RECORDING_NOTIFICATION_PORT.recordingStarted` — deliver one `RECORDING_STARTED` per participant, dedupe-keyed per recording start. Depends on T016, T024.
- [X] T045 [P] [US5] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\certificate-notification.adapter.ts`: implement `CERTIFICATE_NOTIFICATION_PORT.certificateReady` (US7) and `sessionFollowUp` — for a no-show verdict deliver `NO_SHOW_FOLLOW_UP` (present → none); deliver `FEEDBACK_REQUEST` per org config; each dedupe-keyed per (occurrence, recipient). Depends on T017, T024.
- [X] T046 [US5] Add the recording fire-point: in `D:\FWInfotech\VideoMeet\apps\api\src\recording\recording.service.ts` `start(...)`, after the committed start transition, call `recordingNotificationPort.recordingStarted(...)` with the originating correlation id. Recording lifecycle untouched. Depends on T044.
- [X] T047 [US5] Rebind the new seams: in `D:\FWInfotech\VideoMeet\apps\api\src\recording\recording.module.ts` import `NotificationsModule` + `{ provide: RECORDING_NOTIFICATION_PORT, useExisting: RecordingNotificationAdapter }`; in `D:\FWInfotech\VideoMeet\apps\api\src\attendance\attendance.module.ts` import `NotificationsModule` + `{ provide: CERTIFICATE_NOTIFICATION_PORT, useExisting: CertificateNotificationAdapter }`. Depends on T044, T045, T025.
- [X] T048 [US5] Add the no-show / feedback fire-point: in the attendance finalize path (`D:\FWInfotech\VideoMeet\apps\api\src\attendance\attendance-finalize.service.ts`), per-recipient + verdict-aware, call `certificateNotificationPort.sessionFollowUp(...)` after the committed finalize. Depends on T045, T047.

### Tests for User Story 5

- [X] T049 [P] [US5] `D:\FWInfotech\VideoMeet\apps\api\test\us5-recording-noshow-feedback.spec.ts`: AC1 recording start → one alert per participant in locale; AC2 re-fired/duplicated start → no second alert (same key); AC3 no-show → one follow-up per (occurrence, recipient); AC4 feedback request → one per (occurrence, recipient); AC5 present participant → no follow-up.

**Checkpoint**: US1–US5 functional.

---

## Phase 8: User Story 6 - Delivery log review; recorded, deduped, PII-redacted, audited (Priority: P2)

**Goal**: Admin/Auditor reads the tenant-scoped delivery log (type, locale, status, dedupeKey,
recipient ref); notable sends/suppressions/invalidations are in the 009 audit trail; operational
logs redact PII; provider webhooks reconcile status idempotently and never create.

**Independent Test**: Produce a sent reminder + de-duped no-op + cancellation notice + simulated
bounce; assert the log shows each with type/locale/status/dedupeKey/timestamp/recipientRef; auditor
read-only (no author/trigger/resend); notable events in the audit chain; ops logs PII-redacted;
simulated webhook updates idempotently, duplicate → no change, unknown id → creates nothing;
tenant-scoped.

### Implementation for User Story 6 — delivery-log read (contracts/delivery-log.md)

- [X] T050 [P] [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\dto\notification-log.dto.ts`: `NotificationLogListDto` (item: id, kind, channel, state, locale, status, dedupeKey, sourceRef, recipientRef, recipientDisplayName, reason, correlationId, timestamps; cursor `nextCursor` — NO renderedBody in list) + `NotificationLogEntryDto` (adds renderedSubject/renderedBody/providerMessageId/lastWebhookAt).
- [X] T051 [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-log.service.ts`: cursor-paginated list (newest first, filters kind/status/channel — the existing `buildPage`/`pageLimit` convention) + get-one; org-scoped via `TenantPrismaService`; never returns the raw address. Depends on T005.
- [X] T052 [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-log.controller.ts`: `@OrgScoped()` `/orgs/{orgId}/notifications/log` GET list + GET `/{id}` (`notification:read` — Owner/Admin/Auditor; NO POST/PUT/DELETE, no resend/trigger endpoint). `@nestjs/swagger`. Register in `NotificationsModule`. Depends on T051.

### Implementation for User Story 6 — provider webhook (contracts/webhook.md)

- [X] T053 [P] [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\dto\notification-webhook.dto.ts`: Zod schema `notificationWebhookSchema` (`event` ∈ delivered|bounced|failed, `providerMessageId`, `occurredAt`, optional `reason`) + the ack DTO (`status` ∈ applied|noop|ignored).
- [X] T054 [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-webhook.service.ts`: match by `providerMessageId` → its row's org is authoritative; monotonic terminal status (backwards/duplicate → noop); unknown/cross-tenant → ignored (never create); bounce/failure → `notification.bounced` audit + `lastWebhookAt`. Idempotent. Depends on T005, T022.
- [X] T055 [US6] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\notification-webhook.controller.ts`: `@Public()` `POST /notifications/webhooks/{provider}` — HMAC signature over canonical re-serialization + Zod parse BEFORE business logic (`WEBHOOK_VALIDATION_FAILED` 400) → service. Mirrors `apps/api/src/billing/webhooks.controller.ts`. Register in `NotificationsModule`. Depends on T053, T054.

### Tests for User Story 6

- [X] T056 [P] [US6] `D:\FWInfotech\VideoMeet\apps\api\test\us6-delivery-log-and-webhook.spec.ts`: AC1 mixed deliveries shown with type/channel/locale/status/dedupeKey/timestamp/recipientRef (org-scoped); AC2 auditor read-only — no author/trigger/resend; AC3 notable send/suppression/invalidation in the 009 audit trail; AC4 ops logs PII-redacted (no clear email/phone/name, SC-006); AC5 webhook updates idempotently (duplicate → no change, unknown id → creates nothing, SC-009); AC6 tenant isolation (org B sees only B).

**Checkpoint**: US1–US6 functional; the exactly-once ledger + webhook reconciliation observable.

---

## Phase 9: User Story 7 - Certificate-ready + billing notifications via the same path (Priority: P3, V1)

**Goal**: Certificate-ready notice to the subject; billing notices to the billing contact — both
rendered from org templates, in locale, de-duplicated, with NO financial-sensitive data.

**Independent Test**: Drive 013's certificate-issued → one CERTIFICATE_READY (link affordance,
deduped per subject+certificate); drive each 015 billing kind → one notice each (deduped per
org+billing-event), no card/financial data in content or log; re-fired → no second; notable
billing/cert sends audited.

### Implementation for User Story 7

- [X] T057 [US7] Wire the certificate fire-point: in `D:\FWInfotech\VideoMeet\apps\api\src\attendance\certificate.service.ts` `issueForSession(...)`, per newly-created certificate, call `certificateNotificationPort.certificateReady(...)` (uses the adapter from T045). Certificate issuance untouched. Depends on T045, T047.
- [X] T058 [P] [US7] Create `D:\FWInfotech\VideoMeet\apps\api\src\notifications\adapters\billing-notification.adapter.ts`: implement `BILLING_NOTIFICATION_PORT.notify` — map each `BillingNotificationKind` to its `NotificationKind`, deliver one notice to the billing contact, dedupe-keyed per (org, billing event); the intent carries only org+kind+correlationId (already finance/PII-free) — assert no card data path. Depends on T024.
- [X] T059 [US7] Rebind 015's `BILLING_NOTIFICATION_PORT`: in `D:\FWInfotech\VideoMeet\apps\api\src\billing\billing.module.ts` import `NotificationsModule` + change `{ provide: BILLING_NOTIFICATION_PORT, useExisting: BillingNotificationAdapter }`. Interface unchanged. Depends on T058, T025.

### Tests for User Story 7

- [X] T060 [P] [US7] `D:\FWInfotech\VideoMeet\apps\api\test\us7-certificate-billing-delivery.spec.ts`: AC1 certificate-issued → one CERTIFICATE_READY with `{{certificateUrl}}`, deduped per subject+certificate, in locale; AC2 each billing kind → one notice per (org, billing event) from the org template; AC3 NO card/financial-sensitive data in content or log (SC-010); AC4 re-fired cert/billing intent → no second send + notable sends audited.

**Checkpoint**: All backend user stories (US1–US7) functional.

---

## Phase 10: Cross-cutting backend test suites (Article XV negative coverage)

**Purpose**: The dedicated negative/critical-path suites the plan mandates, spanning all stories.

- [X] T061 [P] `D:\FWInfotech\VideoMeet\apps\api\test\notifications-authorization-matrix.spec.ts`: every surface × every role — `notification:read` (Owner/Admin/Auditor) vs `notification:manage` (Owner/Admin only, MFA-gated); auditor strictly read-only; default-deny everything else; manage-without-MFA → `MFA_ENROLLMENT_REQUIRED` (SC-008).
- [X] T062 [P] `D:\FWInfotech\VideoMeet\apps\api\test\notifications-tenant-isolation.spec.ts`: templates, lead-times, delivery-log, and webhook reconciliation never cross an org boundary; cross-tenant template/log id → `NOTIFICATION_NOT_FOUND` (indistinguishable from nonexistent); webhook for another tenant's id → ignored, never creates (SC-011).
- [X] T063 [P] `D:\FWInfotech\VideoMeet\apps\api\test\notifications-audit-completeness.spec.ts`: every notable send/suppression/invalidation/bounce + template/lead-time write emits the correct `notification.*` event into the 009 hash-chained recorder; ordinary per-reminder sends are delivery-log evidence (NOT audit); `reminder.fired` stays 002's sweeper; audit bodies carry no recipient address/body (SC-007).
- [X] T064 [P] `D:\FWInfotech\VideoMeet\apps\api\test\notifications-locale-fallback.spec.ts`: render order org-locale → built-in-locale → built-in-English; unresolved locale → English; every kind/state renders in both en + hi from either source — zero unrenderable (SC-005); plus the stale-intent suppression rule (occurrence already started/ended → SUPPRESSED with reason, FR-010).
- [X] T065 [P] Create `D:\FWInfotech\VideoMeet\apps\api\test\notifications-helpers.ts`: shared test fixtures (org/user/meeting/occurrence factories, a signed-webhook helper, dev-mailbox assertion helpers) reused by the us*/notifications-* specs.

**Checkpoint**: Backend complete with full acceptance + negative coverage. Run the API gate.

---

## Phase 11: Contract regeneration (Article XI — gate before any frontend)

**Purpose**: Emit OpenAPI + regenerate the committed typed client so the admin app can consume it.

- [X] T066 Run `pnpm --filter @repo/api-client generate` (runs `openapi:emit` first). Confirm the new `/orgs/{orgId}/notifications/templates`, `/lead-times`, `/log`, and `/notifications/webhooks/{provider}` operations appear in `D:\FWInfotech\VideoMeet\packages\api-client\src\schema.ts` (generated AND committed). Depends on T036, T039, T052, T055.

**Checkpoint**: `@repo/api-client` carries the notification operations. Frontend may begin.

---

## Phase 12: Frontend (apps/admin) — template editor, lead-times, delivery log (Priority: P1)

**Goal (FR-029/FR-030)**: Owner/Admin author templates (en + hi) + configure lead-times; Owner/
Admin/Auditor view the delivery log (Auditor read-only) — localized (en + hi), accessible,
generated-client only.

### i18n + hooks (generated client only — Article XIX)

- [X] T067 [P] Edit `D:\FWInfotech\VideoMeet\apps\admin\src\locales\en\translation.json` and `D:\FWInfotech\VideoMeet\apps\admin\src\locales\hi\translation.json` (additive): `notification.*` keys (template editor, lead-times, delivery-log columns/statuses/kinds) + the three `nav.*` link labels.
- [X] T068 [P] Create `D:\FWInfotech\VideoMeet\apps\admin\src\hooks\use-notification-templates.ts`: TanStack Query hooks over `@repo/api-client` (`apiClient.GET/PUT/DELETE`) for template list/get/upsert/delete. Mirrors `use-retention.ts`. Depends on T066.
- [X] T069 [P] Create `D:\FWInfotech\VideoMeet\apps\admin\src\hooks\use-notification-lead-times.ts`: GET/PUT lead-times over the generated client. Depends on T066.
- [X] T070 [P] Create `D:\FWInfotech\VideoMeet\apps\admin\src\hooks\use-notification-log.ts`: cursor-paginated list + get-one over the generated client. Depends on T066.

### Pages + routing/nav

- [X] T071 [US3] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-templates.tsx`: per-(kind,state,locale) en+hi subject/body editor (RHF + Zod, bounded-placeholder hints, validation surfacing 422), Admin-gated UI; accessible + i18n. Depends on T068, T067.
- [X] T072 [US3] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-lead-times.tsx`: org reminder lead-time set editor (offsets, bounds, vertical-default hint; surfaces `INVALID_LEAD_TIME`). Depends on T069, T067.
- [X] T073 [US6] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-log.tsx`: tenant-scoped delivery-log table (kind/channel/locale/status/dedupeKey/timestamp/recipientRef + filters + cursor paging + a single-entry rendered-content view); Auditor read-only (no author/trigger/resend controls). Depends on T070, T067.
- [X] T074 [US3] Register routes in `D:\FWInfotech\VideoMeet\apps\admin\src\app.tsx` (`/notifications/templates`, `/notifications/lead-times`, `/notifications/log`) and nav links in `D:\FWInfotech\VideoMeet\apps\admin\src\components\admin-shell.tsx` (using the T067 `nav.*` keys). Depends on T071, T072, T073.

### Frontend tests (Article XX — component tests + MSW from the OpenAPI contract)

- [X] T075 [P] [US3] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-templates.test.tsx`: renders en + hi fields, validates + saves via MSW, surfaces a 422, hides authoring controls for non-admin (UI gating). FR-029.
- [X] T076 [P] [US6] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-log.test.tsx`: renders entries (kind/locale/status/dedupeKey/recipientRef), filters + pagination via MSW, asserts NO author/trigger/resend control for a read-only Auditor. FR-030.
- [X] T077 [P] [US3] Create `D:\FWInfotech\VideoMeet\apps\admin\src\pages\notifications\notification-lead-times.test.tsx`: renders + saves a valid set, surfaces `INVALID_LEAD_TIME`. (Add MSW handlers for the three notification surfaces to the admin test setup.)

**Checkpoint**: Admin surfaces functional, localized, accessible, generated-client only, MSW-tested.

---

## Phase 13: Polish & Cross-Cutting Concerns

- [X] T078 [P] Update `D:\FWInfotech\VideoMeet\specs\016-notifications\quickstart.md` if any path/flow drifted during implementation (keep it accurate to the shipped code).
- [X] T079 Document the explicit V2 deferrals as code comments where the seam lives: SMS/PUSH channels + India SMS DLT compliance (`builtin-templates.ts` / port comments), quiet hours (lead-time service), BullMQ durable-queue scale path (delivery service), visual template designer, rich/HTML body, and the V2 `ReminderLeadTimeConfig` table extension point. FR-031 + research R2/R13.
- [X] T080 Confirm the `NOTIFICATION_LOG` retention class is registered in 014's `RetentionService.classConfig()` (`apps/api/src/admin/retention.service.ts`) with a no-premature-deletion safe default + the `NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS` window (FR-027, research R14); add a focused assertion to `notifications-audit-completeness.spec.ts` or a small retention spec.
- [X] T081 Run the full quality gates from repo root (set `$env:DATABASE_URL` first): `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build`, and `pnpm -r --workspace-concurrency=1 test` (suites SEQUENTIAL). Re-run the api suite up to 3× on a Windows "Worker exited unexpectedly" infra crash (not a code failure) per CLAUDE.md; re-run an admin/web UI spec in isolation before treating a load-flaky timeout as a defect.

---

## Dependencies & Execution Order

### Phase dependencies

- **Phase 1 Setup**: no dependencies.
- **Phase 2 Foundational**: depends on Setup; BLOCKS all user stories. Within it: T004→T005→T006 (schema→migration) gate the data layer; T007→T009 (audit) and T008 (rbac) are parallel; T012/T013 feed T023/T024; T015–T021 ports are parallel; T024 (delivery core) depends on T013/T018/T020/T022/T023; T025 (module) depends on T024.
- **Phase 3–9 (US1–US7)**: all depend on Phase 2. US1 establishes the delivery/dedupe path that US2–US7 reuse, but each story is independently testable. US7 (certificate half) depends on T045/T047 created in US5; US5 and US7 share the certificate adapter.
- **Phase 10 cross-cutting suites**: depend on the stories they cover (run after US1–US7).
- **Phase 11 contract regen (T066)**: depends on all controllers (T036, T039, T052, T055) — GATE before frontend.
- **Phase 12 frontend**: depends on T066.
- **Phase 13 polish**: depends on all desired stories + the gate run last.

### User-story dependencies

- **US1 (P1)**: after Foundational — no dependency on other stories (MVP critical path).
- **US2 (P1)**: after Foundational — reuses US1's delivery core; independently testable.
- **US3 (P1)**: after Foundational — render uses templates US1 reads, but authoring/log are independent surfaces.
- **US4 (P1, V1)**: after Foundational; reuses the US1 `EmailNotificationAdapter` (extends it additively).
- **US5 (P2)**: after Foundational; adds the recording + certificate adapters/seams.
- **US6 (P2)**: after Foundational; observes/reconciles the flows US1–US5 produce.
- **US7 (P3, V1)**: after Foundational; reuses US5's certificate adapter + rebinds billing.

### Within each user story

- Tests are authored against the story's acceptance criteria; DTOs/services before controllers; adapters before their cross-module rebinding; fire-points after the adapter exists.

### Parallel opportunities

- Setup: T002, T003 in parallel.
- Foundational: T007, T008, T010, T011 in parallel; T012, T013 in parallel; ports T015–T021 in parallel; T022 after T007.
- Each story's `[P]` test file is parallel with sibling `[P]` tasks (different files).
- Cross-cutting suites T061–T065 fully parallel.
- Frontend hooks T068–T070 parallel (after T066); pages T071–T073 parallel after their hook; tests T075–T077 parallel.

---

## Parallel Example: User Story 1

```text
# After Foundational (Phase 2) completes, US1 implementation:
Task T026 [US1] EmailNotificationAdapter.reminderDue
Task T027 [US1] rebind NOTIFICATION_PORT in meetings.module.ts   # after T026
# US1 tests (parallel, different files):
Task T029 [P] [US1] us1-reminder-delivery.spec.ts
Task T030 [P] [US1] us1-reminder-dedupe-idempotency.spec.ts
```

---

## Implementation Strategy

### MVP first (the prompt-pack tasks-note MVP = US1 + US2 + US3)

1. Phase 1 Setup → Phase 2 Foundational (CRITICAL — blocks everything).
2. Phase 3 US1 (reliable, localized, exactly-once reminder) → STOP and VALIDATE.
3. Phase 4 US2 (waiting-host alert) + Phase 5 US3 (admin templates + lead-times) → the email
   reminders + start/waiting alerts + admin authoring MVP, all idempotent.

### Incremental delivery (V1, then P2/P3)

4. Phase 6 US4 (cancel/reschedule notices + stale invalidation — V1).
5. Phase 7 US5 (recording-started / no-show / feedback — P2) + Phase 8 US6 (delivery log + webhook
   — P2) + Phase 9 US7 (certificate + billing delivery — P3, V1).
6. Phase 10 cross-cutting suites → Phase 11 contract regen → Phase 12 frontend → Phase 13 polish + gates.

### Build-order obligations honored (strict numeric 001→019)

- This feature OWNS delivery: it rebinds the EXISTING stubs left by 002 (`NOTIFICATION_PORT`,
  additively extended for cancel/reschedule), 003 (`LOBBY_NOTIFICATION_PORT`), 015
  (`BILLING_NOTIFICATION_PORT`) and ADDS the two new delivery seams 008/013 left without one —
  every existing interface frozen, each rebinding via `useExisting`, with a proving test per seam.
- Higher-numbered capabilities are consumed via ports + safe defaults: recipient locale (001/014),
  communication preference (012), retention value (014), branding shell (017). Interfaces unchanged
  when those features repoint later. All recorded in plan.md "Deferred dependencies".

---

## Notes

- NO-LIVE-SEND everywhere: every notification is rendered + recorded; nothing is transmitted. Tests
  assert via the delivery log + dev mailbox.
- Exactly-once is the `NotificationLog.dedupeKey` UNIQUE constraint — the row IS the idempotency
  record. Never add a second dedupe store.
- No new sweeper at MVP: reminders ride 002's per-minute `ReminderSweeper`; billing rides 015's
  sweeper/webhook; waiting/recording/certificate fire at-source. BullMQ is the documented V2 path.
- `@ApiProperty` needs explicit `type:` (tsx emits no decorator metadata); webhook boundary is Zod;
  admin payloads are class-validator DTOs under the global whitelist pipe.
- Run DB-hitting tests with `$env:DATABASE_URL` set; gates run the test suite SEQUENTIALLY
  (`--workspace-concurrency=1`).
</content>
</invoke>
