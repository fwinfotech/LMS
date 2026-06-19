# Implementation Plan: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring`
**Inputs:** `speckit-prompts/033-notifications-wiring/plan.md` · spec: `specs/033-notifications-wiring/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(The notification-center bell/preferences UI
  lands in the web/mobile surfaces; this slice is backend only — `apps/api` + `apps/worker`.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (`Clock`, `IdGenerator`, `ForbiddenError`/`NotFoundError`, `AUDIT_RECORD` port),
  `@repo/jobs` (the transactional outbox `appendToOutbox`, `OutboxDispatcher`/`OutboxRepository`,
  `runOnce` effectively-once dedup, `BullJobQueue`/`createWorker`, `isTickMissed`/`nextTick`),
  `@repo/i18n` (`resolveLocale`, `formatDateTime`, `formatNumber`, `DEFAULT_LOCALE`/`DEFAULT_TIMEZONE`),
  `Zod` for the provider deliverability webhook boundary (Art. XVIII). Extends the **021**
  `NotificationsService.notify(NotifyInput)` (the single in-app delivery surface) and consumes
  `ConsentService.isGranted(tenantId, subjectId, purposeKey)` (009) for the `contact_details` channel gate.
- **Storage:** PostgreSQL. New models: `NotificationPreference` (per recipient × category × channel),
  `NotificationTemplate` (per category × locale), `DeliveryAttempt` (per notification × channel status
  machine), `SuppressionEntry` (address × channel), `ReminderSchedule` (due-date-derived ticks). Reuse
  021's `Notification`, 003's `OutboxEvent` + `ProcessedMessage` (the dedup inbox), 010's `UserProfile`
  (`locale`, `timezone`, `notifyEmail`/`notifyPush`/`notifyInApp`), `Account` (`email`, `emailVerified`),
  017's `Assessment.dueAt`, 022's `DiscussionThread` (`kind = announcement`). Raw SQL only for the
  reminder-due `FOR UPDATE SKIP LOCKED` claim (mirrors `OutboxRepository.claimBatch`).
- **Testing:** Vitest — unit (category resolution + required-vs-optional preference, template render with
  locale/timezone formatting, suppression matching, reminder lead-time computation), integration (outbox
  subscriber idempotency via `runOnce`, per-channel `DeliveryAttempt` status + bounded retry, consent-gated
  send refusal, suppression block, reminder dedup), invariants-gate (exactly-once per event per recipient,
  no delivery to a suppressed address, no delivery on a consent-less channel, no cross-tenant/cross-recipient
  delivery). Contract coverage via the shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (`modules/notifications` extended — preferences/announcement routes + provider
  callback) **and** worker (new `notifications` subscriber mode + `scheduler` reminder mode + BullMQ
  channel-send workers).
- **Project Type:** SpecKit "Web application" structure; backend-only contribution across `apps/api` and
  `apps/worker` (+ the shared Prisma schema in `packages/database`). No new app shell.
- **Performance Goals:** in-app notification visible < 3s after the producing event reaches the outbox (SC-001
  off the request path); email/push enqueued within the same fan-out tick; reminder fires within its lead
  time in ≥ 95% of cases (SC-002); preference read p95 < 200 ms (tenant+recipient-indexed).
- **Constraints:** tenant + recipient isolation (IV) on every notification, preference, delivery attempt,
  suppression entry, and reminder; single outbox subscriber owns event→notification (XIV); jobs idempotent +
  retry-safe with DLQ + missed-tick alarm (VII); consent gate (VI) on contact channels via the
  `contact_details` purpose; localized templates in the recipient's language + timezone, UTC stored (XV);
  `Idempotency-Key` on the announcement POST (X); Zod-validated, signature-verified, replay-safe provider
  callback (XVIII); typed errors 403 (authz/consent) / 409 (invalid-state) / 422 (validation); `/v1`. No
  secrets/addresses/PII in logs (V/XIII).
- **Scale/Scope:** tens of thousands of notifications/day/tenant once producers are wired; six in-scope event
  types; two reminder ticks (24h + 1h) per assessment due date per enrolled learner; three channels.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The outbox subscriber is the **single owner** turning events into
  notifications (XIV); each event is processed effectively-once via `runOnce` over `ProcessedMessage` (VII);
  in-app creation never blocks on an external channel (channels are independent `DeliveryAttempt`s, VII);
  contact-channel delivery is consent-gated via `ConsentService.isGranted(..., 'contact_details')` (VI);
  templates render in the recipient's locale + timezone with UTC storage (XV); preferences/deliveries are
  tenant+recipient-scoped (IV/V); the announcement POST carries `Idempotency-Key` and writes append-only
  audit (X/II); the provider callback is Zod-validated at the boundary (XVIII). Producer-side additions
  (`BadgeAwarded`, `AnnouncementPosted` events) keep producers emitting to the outbox without calling
  notifications directly (XIV).
- [x] Gate 2 (post-design): re-checked. All new models carry `tenant_id` with tenant-aware indexes (IV);
  `SuppressionEntry`/`DeliveryAttempt` are mutable operational records (not audit), so no append-only trigger
  is added — the announcement-send audit reuses the existing append-only `audit_log` via `AUDIT_RECORD` (IX).
  Deviations (no per-user reminder-lead override, no rich-cohort announcement targeting, provider adapters
  behind ports with a default no-op + log adapter rather than a concrete vendor) are scope reductions
  recorded in Complexity Tracking, not constitution violations.

Compliance notes:
- **Art. XIV (single subscriber owner):** exactly one subscriber — `NotificationOutboxSubscriber` — is
  registered in the worker's outbox dispatcher for the six in-scope event types. Producers emit to the outbox
  only (015/019/020/022/024); none call `notify()` directly.
- **Art. VII (idempotent/retry-safe):** the subscriber wraps each event in `runOnce(envelopeMessageId,
  'notifications', …)`; channel sends run on BullMQ with bounded `attempts` + `removeOnFail` DLQ; reminder
  ticks dedup on `(tenant, recipient, assessment, leadTime)`; missed reminder ticks raise an alarm via
  `isTickMissed`.
- **Art. VI (consent):** email/push delivery calls `isGranted(tenantId, recipientId, 'contact_details')`;
  absent consent → the `DeliveryAttempt` is recorded `suppressed (no_consent)` and the channel is skipped,
  while in-app and required-category in-app delivery still occur.

## Design notes

- **data-model.md:** new aggregates `NotificationPreference` (category × channel, `required` flag derived
  from the category, not stored mutable), `NotificationTemplate` (category × locale → title/body pattern),
  `DeliveryAttempt` (status machine `queued → sent → delivered | failed | suppressed`, bounded `attempts`),
  `SuppressionEntry` (`address` × `channel` × `reason` hard-bounce/complaint), `ReminderSchedule`
  (`assessmentId` + `recipientId` + `leadTime` + `fireAt` + `firedAt?`). Value objects `NotificationCategory`
  (required set = `security_account`, `certificates_grades`, `enrollment_deadlines`, `announcements`;
  optional = `badges`, `social`, `promotional`), `Channel` (`in_app | email | push`), `DeliveryStatus`.
  Invariants: exactly-one notification per `(event, recipient)`; required categories always delivered on ≥1
  channel; no send to a suppressed address; no contact-channel send without consent. New events
  `BadgeAwarded` (024) + `AnnouncementPosted` (022) added to the outbox so the subscriber can consume them.
  Migration adds five tables; no new append-only triggers.
- **contracts/:** REST under `/v1` — `GET /v1/notifications/preferences`,
  `PUT /v1/notifications/preferences` (422 on invalid category/channel; required categories non-mutable →
  409), `POST /v1/announcements` (`Idempotency-Key` required; 403 authz, 422 validation; append-only audit),
  and the public `POST /v1/notifications/provider-callbacks/:provider` (Zod-validated, signature-verified,
  replay-safe bounce/complaint ingestion). The 021 in-app center routes are unchanged. Internal (non-HTTP):
  the outbox subscriber, the BullMQ channel-send queues, and the reminder scheduler tick. OpenAPI 3.1;
  `@repo/api-client` regenerated.
- **application:** use cases `HandleDomainEvent` (the subscriber: map event → category + recipients →
  per-channel fan-out), `SendOnChannel` (resolve preference + consent + suppression, render template, attempt
  delivery, record `DeliveryAttempt`), `RecordDeliveryStatus`, `UpdatePreferences`,
  `IngestDeliverabilityFeedback` (bounce/complaint → suppression + status), `SendAnnouncement`,
  `ScheduleReminders`/`FireDueReminders`. `Clock`/`IdGenerator` injected; no HTTP/SQL/Redis in use cases
  (Art. III) — provider sends go through a `NotifierPort` per channel.
- **infrastructure:** Prisma repositories for the five new models; `NotifierPort` with `InAppNotifier`
  (delegates to 021's `notify`), `EmailNotifier`, `PushNotifier` adapters (concrete vendor deferred — a
  `LoggingNotifier` default per research D2); BullMQ queues `notifications.fanout`,
  `notifications.send.email`, `notifications.send.push`, `notifications.reminders`; a `FOR UPDATE SKIP LOCKED`
  reminder claim; `TemplateRenderer` over `@repo/i18n` (`formatDateTime`/`formatNumber` in the recipient's
  `UserProfile.locale`/`timezone`). The provider callback verifies the signature with 028's
  `CredentialVerifierPort` pattern and dedups via `inbound_webhook_event`/`ProcessedMessage`.
- **presentation:** thin `NotificationPreferencesController` + `AnnouncementsController` +
  `ProviderCallbackController` (the last is public, Zod-guarded, not behind `JwtAuthGuard`). DTOs validated by
  `ValidationPipe` (whitelist); `Idempotency-Key` enforced on the announcement POST.
- **frontend:** **none in this slice.** The preferences screen + bell/badge live in the web/mobile surfaces
  over `@repo/api-client` via TanStack Query (follow-up); device-push token registration is 032's.
- **observability:** spans for the fan-out tick, per-channel send, and reminder tick; SLO signals
  notification-delivery-failure rate, per-channel send latency, retry counts, fan-out lag, reminder
  missed-tick, provider-callback failure. Log fields limited to ids + category + channel + status (never
  addresses/PII).
- **quickstart.md:** publish a producing event (enroll a learner), watch the subscriber create one in-app
  notification + enqueue email, prove idempotency on redelivery, mute an optional category and confirm
  suppression while a required category still delivers, suppress an address via a bounce callback and confirm
  no further send, and run a reminder tick to fire the 24h/1h deadline notifications.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Producer-side `BadgeAwarded` (024) and `AnnouncementPosted` (022) events are added by this slice | 024 currently awards badges via a worker subscriber and 022 stores announcements but neither emits an outbox event; the single-subscriber rule (XIV) requires notifications to consume events, not be called directly | Calling `notify()` from 024/022 directly would scatter notification logic across producers and break the single-owner intent; emitting one event each is the minimal correct wiring |
| Concrete email/push providers deferred to a `NotifierPort` with a default `LoggingNotifier` (no real vendor configured) | The spec defers the provider to plan.md as an adapter choice; the port + status machine + suppression are fully exercised against the logging adapter and a real vendor drops in behind the port | Hard-coding a vendor (SES/FCM) now would couple the slice to credentials/SDKs not yet provisioned and is not needed to prove the delivery pipeline |
| Reminder lead times fixed at 24h + 1h; no per-user/per-org override | The spec's Clarifications fix the defaults and put overrides out of scope | A configurable lead-time aggregate adds a config surface with no current consumer; deferred |
| Announcement targeting = whole-org or one course's enrolled learners only | The spec's Clarifications fix targeting to these two audiences; finer cohorts are out of scope | A segment/cohort targeting engine is a separate capability with no consumer in this release |
| Required-category preferences are non-mutable (a `PUT` that tries to mute a required category → 409) rather than silently ignored | Makes the "always-on service messages" invariant explicit and testable at the boundary (FR-004) | Silently dropping the mute would hide a client bug; an explicit 409 is the honest contract |
| `DeliveryAttempt`/`SuppressionEntry` are mutable operational tables (no append-only trigger) | They are operational state, not audit/consent; the append-only obligation (IX) attaches to the announcement-send `AuditRecord`, which reuses the existing `audit_log` | Making delivery rows append-only would forbid the status transitions the retry machine needs |
