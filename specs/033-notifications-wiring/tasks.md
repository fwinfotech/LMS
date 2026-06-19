# Tasks: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring` · plan: `specs/033-notifications-wiring/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice is backend-only
> (`apps/api` + `apps/worker` + the shared Prisma schema in `packages/database`); no frontend phase.

## Phase 1 — Setup
- [ ] T001 [setup] Scaffold `apps/api/src/modules/notifications` extension folders
  (domain/application/infrastructure/presentation) and `notifications.tokens.ts` injection tokens
  (`NOTIFICATION_PREFERENCE_REPOSITORY`, `NOTIFICATION_TEMPLATE_REPOSITORY`, `DELIVERY_ATTEMPT_REPOSITORY`,
  `SUPPRESSION_REPOSITORY`, `REMINDER_SCHEDULE_REPOSITORY`, `NOTIFIER_PORT_IN_APP`, `NOTIFIER_PORT_EMAIL`,
  `NOTIFIER_PORT_PUSH`, `TEMPLATE_RENDERER`, `CONSENT_GATE`) without touching the shipped 021 in-app
  center files. [NOTIF]
- [ ] T002 [setup] Add config keys `NOTIFICATIONS_EMAIL_PROVIDER`, `NOTIFICATIONS_PUSH_PROVIDER` (default
  `logging`), `NOTIFICATIONS_MAX_DELIVERY_ATTEMPTS`, and the provider-callback signing secret to the
  api/worker config schema in `apps/api/src/config` and `apps/worker/src/config`; register the
  `notifications` + `scheduler` worker modes in the worker mode enum. [NOTIF]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma models `NotificationPreference`, `NotificationTemplate`, `DeliveryAttempt`,
  `SuppressionEntry`, `ReminderSchedule` in `packages/database/prisma/schema.prisma` with the uniques
  (`NotificationPreference (tenantId,recipientId,category,channel)`,
  `NotificationTemplate (tenantId,category,locale,channel)`,
  `DeliveryAttempt (tenantId,recipientId,sourceEventId,channel)`,
  `SuppressionEntry (tenantId,channel,address)`,
  `ReminderSchedule (tenantId,recipientId,assessmentId,leadTime)`) and indexes
  (`DeliveryAttempt (tenantId,status,channel)` + `(tenantId,providerMessageId)`,
  `ReminderSchedule (tenantId,firedAt,fireAt)`); generate the migration; add the five tables to the
  test-harness TRUNCATE list. [NOTIF]
- [ ] T011 [schema] Seed platform-default `NotificationTemplate` rows (`tenantId = NULL`) for each
  category × `en`/`hi` × channel in `packages/database/prisma/seed` (titlePattern/bodyPattern ICU). [NOTIF]
- [ ] T012 [test] Schema/invariant test in `apps/api/src/modules/notifications/notifications.invariant.test.ts`:
  the four dedup/isolation uniques hold (duplicate `(tenant,recipient,sourceEventId,channel)` rejected;
  duplicate `(tenant,recipient,assessment,leadTime)` rejected; duplicate `(tenant,channel,address)`
  suppression rejected) and seeded default templates resolve with the `tenantId = NULL` fallback. [NOTIF]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects in `apps/api/src/modules/notifications/domain/`: `NotificationCategory`
  with the required set (`security_account`, `certificates_grades`, `enrollment_deadlines`,
  `announcements`) + optional set (`badges`, `social`, `promotional`) and `isRequired(category)`;
  `Channel` (`in_app | email | push`); `DeliveryStatus` with legal transitions
  (`queued→sent`, `sent→delivered|failed`, `queued→suppressed`); `LeadTime` (`h24 | h1`) with
  `fireAt(dueAt, leadTime)`. [NOTIF]
- [ ] T021 [test] Domain unit test `domain/notification-category.test.ts` +
  `domain/delivery-status.test.ts` + `domain/lead-time.test.ts`: required-set membership, illegal status
  transitions rejected, `fireAt` = `dueAt − 24h`/`dueAt − 1h`. [NOTIF]
- [ ] T022 [domain] Ports + typed errors: `NotifierPort` (`send(channel, address, rendered) → result`),
  `TemplateRendererPort`, `PreferenceResolverPort`, `ConsentGatePort`,
  and the five repository ports; typed errors `RequiredCategoryNotMutableError` (409) and
  `AnnouncementForbiddenError` (403) in `domain/errors.ts`. [NOTIF]
- [ ] T023 [test] Domain unit test `domain/errors.test.ts` mapping each typed error to its HTTP status
  code/machine-readable code. [NOTIF]
- [ ] T024 [domain] `PreferenceResolver` pure logic: `(category, channel, storedPref, masterSwitch) →
  boolean` returning `true` unconditionally for required categories, intersecting optional categories
  with the `UserProfile.notify*` master switch (default-on absence). [NOTIF]
- [ ] T025 [test] Domain unit test `domain/preference-resolver.test.ts`: required ⇒ always true; optional
  muted ⇒ false; optional default ⇒ true; master-switch off ⇒ false even when category enabled. [NOTIF]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `HandleDomainEvent` use case in `application/handle-domain-event.use-case.ts`: maps each
  consumed event (`LearnerEnrolled`, `GradeCalculated`, `CertificateIssued`, `BadgeAwarded`,
  `AnnouncementPosted`, deadline-reminder) to `{ recipientId, category, notificationType, payload }`,
  derives the deterministic `sourceEventId`, creates the in-app notification first, then enqueues contact
  channels; Clock + IdGenerator injected. [NOTIF]
- [ ] T031 [test] Unit test `application/handle-domain-event.use-case.test.ts`: each event maps to the
  right category/recipient; in-app created before contact enqueue (INV-2); reminder/announcement derive
  the deterministic `sourceEventId` (INV-1). [NOTIF]
- [ ] T032 [app] `SendOnChannel` use case in `application/send-on-channel.use-case.ts`: resolve preference
  (`PreferenceResolver`), gate consent (`ConsentGatePort.isGranted(..., 'contact_details')`), check
  suppression, render the template, attempt delivery via `NotifierPort`, record/advance the
  `DeliveryAttempt`; consent-absent ⇒ `suppressed (no_consent)`; suppressed address ⇒
  `suppressed (suppressed_address)`; never sends in either case. [NOTIF]
- [ ] T033 [test] Unit test `application/send-on-channel.use-case.test.ts`: muted optional skips send;
  required always sends; no-consent ⇒ `suppressed (no_consent)` no send (INV-4); suppressed address ⇒
  `suppressed (suppressed_address)` no send (INV-5); rendered with recipient locale/timezone. [NOTIF]
- [ ] T034 [app] `RecordDeliveryStatus` + `IngestDeliverabilityFeedback` use cases in
  `application/`: bounce/complaint upserts a `SuppressionEntry (tenant,channel,address)` and advances the
  matching `DeliveryAttempt` (correlated by `providerMessageId`) to `failed`/`suppressed`; idempotent on
  `providerEventId`. [NOTIF]
- [ ] T035 [test] Unit test `application/ingest-deliverability-feedback.use-case.test.ts`: hard bounce
  writes suppression + advances attempt; re-ingesting same `providerEventId` is a no-op. [NOTIF]
- [ ] T036 [app] `UpdatePreferences` use case in `application/update-preferences.use-case.ts`: upserts the
  named optional `(category, channel)` pairs for the caller; rejects a required-category mutation with
  `RequiredCategoryNotMutableError` (409); `getPreferenceMatrix` builds the read model
  (`{category, channel, enabled, required}[]`). [NOTIF]
- [ ] T037 [test] Unit test `application/update-preferences.use-case.test.ts`: optional upsert persists;
  required-category mute ⇒ 409 (INV-3); matrix marks required rows `enabled=true, required=true`. [NOTIF]
- [ ] T038 [app] `SendAnnouncement` use case in `application/send-announcement.use-case.ts`: resource-scoped
  authz (admin or course instructor) ⇒ `AnnouncementForbiddenError` (403) otherwise; persists the
  announcement, resolves audience (whole-org or one course's enrolled learners via `EnrollmentsService`),
  appends the `AnnouncementPosted` event, writes the append-only `announcement.sent` `AuditRecord`,
  returns `{ announcementId, audienceType, targetedCount }`. [NOTIF]
- [ ] T039 [test] Unit test `application/send-announcement.use-case.test.ts`: non-admin/non-instructor ⇒
  403; org vs course audience resolution; audit record written; `targetedCount` matches resolved
  recipients. [NOTIF]
- [ ] T03A [app] `ScheduleReminders` + `FireDueReminders` use cases in `application/`: `ScheduleReminders`
  scans upcoming `Assessment.dueAt` for enrolled learners and writes `ReminderSchedule` rows at
  `dueAt − 24h` and `dueAt − 1h`; `FireDueReminders` claims due, un-fired rows, raises a
  `deadline_approaching` notification through the channel pipeline, and stamps `firedAt`; Clock injected. [NOTIF]
- [ ] T03B [test] Unit test `application/reminders.use-case.test.ts`: two rows per `(recipient,assessment)`
  at correct `fireAt`; firing only when `firedAt IS NULL`; re-fire is a no-op (INV-6). [NOTIF]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] Prisma repositories in `infrastructure/`: `PrismaNotificationPreferenceRepository`,
  `PrismaNotificationTemplateRepository` (lookup with `tenantId = NULL` platform-default fallback),
  `PrismaDeliveryAttemptRepository` (upsert keyed on `(tenant,recipient,sourceEventId,channel)`),
  `PrismaSuppressionRepository`, `PrismaReminderScheduleRepository` (incl. the `FOR UPDATE SKIP LOCKED`
  due-reminder claim mirroring `OutboxRepository.claimBatch`); all tenant-scoped. [NOTIF]
- [ ] T041 [test] Integration test `notifications.integration.test.ts` (local Postgres): template fallback
  resolves; delivery-attempt upsert is at-most-once per channel per event; reminder claim returns a row
  once under concurrency (`SKIP LOCKED`); all reads tenant-filtered. [NOTIF]
- [ ] T042 [infra] `NotifierPort` adapters in `infrastructure/notifiers/`: `InAppNotifier` (delegates to
  021's `NotificationsService.notify`), `EmailNotifier`, `PushNotifier`, and the default `LoggingNotifier`
  (no real vendor; records the attempt, logs ids/category/channel/status only — never address/PII);
  `PushNotifier` is a no-op when no active token (not a failure). [NOTIF]
- [ ] T043 [test] Integration test `infrastructure/notifiers/logging-notifier.test.ts`: in-app delegates
  to 021 `notify`; logging adapter records the attempt and logs no address/PII; push with no token is a
  no-op, not a failure. [NOTIF]
- [ ] T044 [infra] `TemplateRenderer` in `infrastructure/template-renderer.ts` over `@repo/i18n`
  (`resolveLocale`, `formatDateTime`, `formatNumber`, INR/timezone default) resolving the recipient's
  `UserProfile.locale`/`timezone` and rendering ICU `titlePattern`/`bodyPattern`; `ConsentGate` adapter
  delegating to 009 `ConsentService.isGranted`. [NOTIF]
- [ ] T045 [test] Integration test `infrastructure/template-renderer.test.ts`: renders title/body in the
  recipient locale + timezone with UTC-stored input; consent gate reflects 009 grant/withdrawal. [NOTIF]
- [ ] T046 [infra] BullMQ queues + workers via `@repo/jobs` `BullJobQueue`/`createWorker` in
  `infrastructure/queues/`: `notifications.fanout`, `notifications.send.email`, `notifications.send.push`
  (bounded `attempts` from config + `removeOnFail` DLQ), `notifications.reminders`; channel-send workers
  call `SendOnChannel`. [NOTIF]
- [ ] T047 [test] Integration test `infrastructure/queues/channel-send.test.ts`: a transient failure
  retries up to the bounded count then lands `failed` (DLQ retained); a redelivered fanout job does not
  duplicate a `DeliveryAttempt`. [NOTIF]
- [ ] T048 [infra] `NotificationOutboxSubscriber` in `apps/worker/src/modules/notifications/`: consumes
  `LearnerEnrolled`, `GradeCalculated`, `CertificateIssued`, `BadgeAwarded`, `AnnouncementPosted`,
  wrapped in `runOnce(envelopeMessageId, 'notifications', …)` (effectively-once via `ProcessedMessage`),
  delegating to `HandleDomainEvent`. [NOTIF]
- [ ] T049 [test] Integration test `apps/worker/src/modules/notifications/notification-outbox-subscriber.test.ts`:
  one in-app notification per event; redelivered envelope is a no-op (INV-1); in-app committed before
  contact enqueue (INV-2). [NOTIF]
- [ ] T04A [infra] Provider-callback ingestion adapter in `infrastructure/provider-callback/`: 028
  `CredentialVerifierPort`/`verifyInbound` signature + replay-window check, Zod schema for
  `{ providerEventId, type, channel, address, providerMessageId? }` (Art. XVIII), dedup on
  `providerEventId` (like `inbound_webhook_event`/`ProcessedMessage`), delegating to
  `IngestDeliverabilityFeedback`. [NOTIF]
- [ ] T04B [test] Integration test `infrastructure/provider-callback/provider-callback.test.ts`: bad
  signature ⇒ reject; invalid payload ⇒ Zod 422; valid bounce writes suppression + advances attempt;
  re-posted `providerEventId` is a safe no-op. [NOTIF]
- [ ] T04C [infra] Producer wiring: append `BadgeAwarded` to the outbox in 024's
  `GamificationService.award` tx (`apps/api/src/modules/gamification/...`) and `AnnouncementPosted` in
  022's announcement-thread write — `appendToOutbox` within the producers' existing transactions, no
  business-logic change. [NOTIF]
- [ ] T04D [test] Integration test asserting 024 award emits exactly one `BadgeAwarded` and 022
  announcement post emits exactly one `AnnouncementPosted` to `outbox_event` within the producer tx. [NOTIF]

## Phase 6 — Presentation
- [ ] T050 [api] `NotificationPreferencesController` in `presentation/` under `JwtAuthGuard` (recipient
  from `@CurrentUser()`, no recipient param): `GET /v1/notifications/preferences` (200 matrix) and
  `PUT /v1/notifications/preferences` (204; 409 required-category; 422 `ValidationPipe` whitelist);
  OpenAPI tag `notifications`; regenerate `@repo/api-client`. [NOTIF]
- [ ] T051 [test] Contract/e2e test `presentation/preferences.controller.test.ts`: GET returns required +
  optional rows; PUT mutes optional; required-category mute ⇒ 409; unknown category/channel ⇒ 422. [NOTIF]
- [ ] T052 [api] `AnnouncementsController` in `presentation/`: `POST /v1/announcements` under
  `JwtAuthGuard`, `Idempotency-Key` required (Art. X), DTO validated (`courseId` required iff
  `audienceType="course"`); 202 `{ announcementId, audienceType, targetedCount }`; 403/409/422; OpenAPI
  tag `announcements`. [NOTIF]
- [ ] T053 [test] Contract/e2e test `presentation/announcements.controller.test.ts`: 202 with
  `targetedCount`; missing `Idempotency-Key` rejected; replay same key ⇒ no-op (different body ⇒ 409);
  non-admin ⇒ 403; missing `courseId` for course audience ⇒ 422. [NOTIF]
- [ ] T054 [api] `ProviderCallbackController` in `presentation/` (public, NOT behind `JwtAuthGuard`):
  `POST /v1/notifications/provider-callbacks/:provider` with `X-Signature`/`X-Timestamp` headers,
  Zod-guarded body, delegating to the provider-callback adapter; 204 on success; 401 bad signature; 422
  Zod failure; OpenAPI tag `notifications`. [NOTIF]
- [ ] T055 [test] Contract/e2e test `presentation/provider-callback.controller.test.ts`: signed bounce ⇒
  204 + suppression; bad signature ⇒ 401; malformed body ⇒ 422; re-post same `providerEventId` ⇒ 204
  no-op. [NOTIF]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] Extend `NotificationsModule` (`apps/api`): import `AuthModule`, `ConsentModule` (009),
  `EnrollmentsModule` (015), `I18nModule` (007), `AuditModule`; provide the new use cases + repositories +
  notifier adapters + renderer; bind all `notifications.tokens.ts` tokens (default `NOTIFIER_PORT_EMAIL`/
  `NOTIFIER_PORT_PUSH` ⇒ `LoggingNotifier`; `NOTIFIER_PORT_IN_APP` ⇒ `InAppNotifier`); export
  `SendOnChannel`/`HandleDomainEvent` for the worker. [NOTIF]
- [ ] T061 [wire] Register `NotificationOutboxSubscriber` in the worker's outbox dispatch path
  (`apps/worker/src/main.ts` alongside `OutboxDispatcher`/`OutboxRepository`/`InMemoryEventBus`) for the
  `notifications` mode; wire the `notifications.fanout`/`send.email`/`send.push`/`reminders` workers; wire
  the `scheduler` mode to run `ScheduleReminders` + `FireDueReminders` with `isTickMissed`/`nextTick`
  missed-tick alarms. [NOTIF]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 EVENT→NOTIFICATION AT-MOST-ONCE: each event wrapped in `runOnce(envelopeMessageId,
  'notifications', …)`; reminder/announcement derive a deterministic `sourceEventId`
  (`reminder:{assessmentId}:{leadTime}:{recipientId}` / `announcement:{threadId}:{recipientId}`); a
  redelivered/retried envelope produces no duplicate notification and no duplicate send (FR-001/FR-010,
  SC-001).
- [ ] INV-2 IN-APP NEVER BLOCKED: the in-app `notification` row + its `DeliveryAttempt` are committed
  before any external channel is enqueued; an email/push failure records a `failed` attempt and never
  deletes/fails the in-app notification (FR-003, SC-001).
- [ ] INV-3 REQUIRED CATEGORIES ALWAYS DELIVERED: `PreferenceResolver` returns `true` for any required
  category; no `NotificationPreference` row is persisted for a required category and a `PUT` to mute one
  is rejected (409) (FR-004, SC-003).
- [ ] INV-4 CONSENT-GATED CONTACT CHANNELS: an email/push attempt sends only when
  `ConsentService.isGranted(tenant, recipient, 'contact_details')` is true; otherwise the attempt is
  `suppressed (no_consent)` and nothing leaves the system (FR-008, SC-004).
- [ ] INV-5 NO DELIVERY TO A SUPPRESSED ADDRESS: before any email/push send the channel checks
  `SuppressionEntry (tenant, channel, address)`; a match yields `suppressed (suppressed_address)`, never a
  send (FR-007, SC-004).
- [ ] INV-6 REMINDER FIRES ONCE PER LEAD: unique `(tenant_id, recipient_id, assessment_id, lead_time)` on
  `ReminderSchedule`; the firing tick raises the notification only when `firedAt IS NULL` (claimed via
  `FOR UPDATE SKIP LOCKED`) then stamps it — re-planning or re-claiming never double-notifies (FR-009/
  FR-010, SC-002).
- [ ] INV-7 ANNOUNCEMENT FAN-OUT IDEMPOTENT: `POST /v1/announcements` is idempotent per `Idempotency-Key`;
  per-recipient fan-out reuses INV-1's deterministic `sourceEventId`, so a retried send produces no
  duplicate notification (FR-010).
- [ ] INV-8 TENANT + RECIPIENT ISOLATION: every new row carries `tenant_id`; every read, send, suppression
  check, preference resolve, and reminder claim filters by tenant (and recipient where applicable); no
  cross-org / cross-recipient delivery path (FR-011, Art. IV/V, SC-005).
