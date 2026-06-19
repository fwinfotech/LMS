# Research: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring`

Records the key decisions made building this slice and the alternatives weighed. This is the heaviest
notification increment: it activates the dormant `notify()` surface (021) by making the worker the
single outbox subscriber that turns domain events into notifications, and adds the channels,
preferences, templates, delivery tracking, suppression, deliverability ingestion, and the 24h+1h
reminder pipeline that 021/023/032 documented as follow-ups. Items the built code reveals beyond the
spec are marked **(inferred)**.

## Decisions

### D1 — One worker subscriber owns the outbox→notification fan-out (Art. XIV)
**Decision.** Add a single `NotificationOutboxSubscriber` registered in the worker's outbox dispatch
path (the `OutboxDispatcher` + `OutboxRepository` + `InMemoryEventBus` already wired in
`apps/worker/src/main.ts`). It is the **only** consumer that turns domain events into notifications;
producers keep emitting via `appendToOutbox` and never call notifications directly.
**Rationale.** The worker already runs the durable relay (`OutboxDispatcher.tick`, `FOR UPDATE SKIP
LOCKED`); registering a subscriber there satisfies Art. XIV's single-owner rule and keeps creation off
the request path (FR-001). 015/019/020 already append `LearnerEnrolled`, `GradeCalculated`,
`CertificateIssued` to the outbox — no change needed for those.
**Alternatives rejected.** Letting each producer call `NotificationsService.notify()` inline (scatters
ownership, blocks the request path, violates Art. XIV); a second relay process (the `worker` mode
already exists).

### D2 — Effectively-once event handling via `runOnce`/`ProcessedMessage`, default no-op `LoggingNotifier`
**Decision.** The subscriber wraps each event in `@repo/jobs` `runOnce(envelopeMessageId,
'notifications', …)` (which inserts a `ProcessedMessage` row, swallowing P2002), so a redelivered or
retried envelope is a no-op (FR-001, FR-010, SC-001). Email/push go through a `NotifierPort` whose
**default adapter is a `LoggingNotifier`** — the concrete vendor (e.g. SES + FCM/APNs) drops in behind
the port later; the spec defers the provider to plan as an adapter choice.
**Rationale.** `runOnce` is the project's proven effectively-once primitive (already used by other
handlers); it is multi-instance and restart safe, unlike an in-memory set, and keeps Redis out of the
correctness path (Art. VIII). The logging adapter fully exercises the status machine + suppression
without provisioning vendor credentials (Art. XII keeps the domain vendor-free).
**Alternatives rejected.** Redis-only dedup (cache is not a source of truth); hard-coding a vendor SDK
in the domain (couples business rules to infrastructure not yet provisioned).

### D3 — Channels delivered independently behind a `NotifierPort`; in-app never blocked
**Decision.** Model `in_app | email | push` as independent channels. In-app creation happens
synchronously in the subscriber (via 021's `notify`); email and push are enqueued to BullMQ
(`notifications.send.email`, `notifications.send.push`) and delivered through the `NotifierPort`
(`InAppNotifier`, `EmailNotifier`, `PushNotifier`). An external channel's failure records a failed
`DeliveryAttempt` but never rolls back the in-app notification (FR-003, SC-001).
**Rationale.** Art. XII ports-and-adapters; Art. VII moves slow external I/O off the subscriber tick;
the existing `BullJobQueue` provides queues, bounded retry, and a DLQ.
**Alternatives rejected.** Synchronous email/push in the subscriber (blocks the relay tick, couples
in-app success to provider latency); a single generic channel (loses per-channel status/retry).

### D4 — Required vs optional categories enforced in the domain; channel master-switch on `UserProfile`
**Decision.** A `NotificationCategory` value object classifies each type and marks four categories
**required** (always delivered, non-mutable): `security_account`, `certificates_grades`,
`enrollment_deadlines`, `announcements`. All others (`badges`, `social`, `promotional`) are
**optional**. A `PreferenceResolver` resolves `(recipient, category, channel) → deliver?`, returning
`true` unconditionally for required categories. The recipient's per-channel master switches reuse 010's
`UserProfile.notifyEmail`/`notifyPush`/`notifyInApp`; the per-category opt-outs live in a new
`NotificationPreference` row (FR-004, SC-003).
**Rationale.** Honors the spec Clarification exactly; keeping the required-set in a domain VO (not a
mutable DB flag) makes "required is non-mutable" an invariant (Art. II), and reusing `UserProfile`'s
existing notify flags avoids a second channel-master concept.
**Alternatives rejected.** Storing `required` as a per-row boolean (mutable, drifts); a controller-only
check (Art. V says policy lives in the application layer).

### D5 — Consent gates contact channels via `ConsentService.isGranted(..., 'contact_details')`
**Decision.** Before sending email or push the subscriber calls the real
`ConsentService.isGranted(tenantId, recipientId, 'contact_details')` (009); a missing/withdrawn consent
records a `DeliveryAttempt` of `suppressed (no_consent)` and skips that channel. In-app is never
consent-gated — it is the account's own service surface (FR-008, SC-004).
**Rationale.** Art. VI denies protected personal-data flows (sending to an email/device) when consent
is absent; reuses the consent module's existing `isGranted` rather than re-deriving consent.
**Alternatives rejected.** Gating in-app too (over-broad — required service messages must reach the
user); a private consent copy in notifications (duplicates the ledger).

### D6 — Localized templates rendered per recipient locale + timezone (Art. XV)
**Decision.** A `NotificationTemplate` (per category × locale) holds title/body patterns; a
`TemplateRenderer` resolves the recipient's `UserProfile.locale`/`timezone` and uses `@repo/i18n`
(`formatDateTime`, `formatNumber`, INR default) to render, storing the rendered `title`/`body` on the
021 `notification` row (back-compatible with its columns).
**Rationale.** Art. XV requires localized notifications, UTC storage, tz-rendered output, INR default;
reuses 007's formatters and 010's profile locale/timezone.
**Alternatives rejected.** Caller-supplied verbatim `title`/`body` (021's MVP — not localized);
client-side rendering (email/push have no client).

### D7 — Per-channel `DeliveryAttempt` status machine with bounded retry + DLQ
**Decision.** Each channel send is a `DeliveryAttempt` moving
`queued → sent → delivered | failed | suppressed`. Transient failures retry via BullMQ backoff up to a
bounded count; exhausted attempts land in the channel queue's DLQ (`removeOnFail` retention) and the
attempt is `failed` (observable). `delivered`/`failed` are advanced by deliverability callbacks (D8)
(FR-006).
**Rationale.** Mirrors the outbox's own discipline at the channel layer (Art. VII); per-channel status
is the SLO signal Art. XIII names (notification-delivery failures).
**Alternatives rejected.** Fire-and-forget sends (no operability, can't suppress on bounce); one mutable
status on the notification (loses per-channel independence, FR-003).

### D8 — Deliverability callbacks ingested via 028's signature-verified inbound pattern
**Decision.** Provider bounce/complaint callbacks arrive on a public endpoint that reuses 028's inbound
pattern — signature + replay-window verified via the `CredentialVerifierPort` / `verifyInbound`
discipline, then a **Zod-validated** payload (Art. XVIII), idempotent on the provider event id (like
`inbound_webhook_event`). A hard bounce/complaint upserts a `SuppressionEntry`
`(tenant, channel, address)` and advances the matching `DeliveryAttempt` to `failed`/`suppressed`. The
send path consults the suppression list before every contact send and never delivers to a suppressed
address (FR-007, SC-004).
**Rationale.** Art. XVIII validates untrusted external payloads at the boundary with Zod; 028 already
owns the signed inbound surface, so this rides that pattern instead of a new webhook auth.
**Alternatives rejected.** Trusting unsigned callbacks (forgeable suppression / DoS); a bespoke verifier
(028's already exist).

### D9 — 24h + 1h reminders scheduled from assessment due dates; idempotent ticks
**Decision.** A scheduler mode reads upcoming `Assessment.dueAt` (the same field 023's `CalendarService`
reads) for enrolled learners and writes a `ReminderSchedule` per `(recipient, assessment, leadTime)` at
`dueAt − 24h` and `dueAt − 1h`. A `FOR UPDATE SKIP LOCKED` claim (mirroring `OutboxRepository.claimBatch`)
picks due, un-fired reminders and raises a `deadline_approaching` notification through the normal channel
pipeline, then stamps `firedAt`. Lead times are fixed (no per-user/org override).
**Rationale.** Honors the spec Clarification (24h + 1h, fixed). The schedule row + `firedAt` stamp +
unique `(tenant, recipient, assessment, leadTime)` make both the planning tick and the firing tick
idempotent (FR-009, FR-010, SC-002); `isTickMissed`/`nextTick` (`@repo/jobs`) cover missed-tick alarms.
`enrollment_deadlines` is required, so reminders always deliver on at least in-app.
**Alternatives rejected.** A per-minute cron scanning all due dates with no schedule row (no idempotency
anchor, risk of double-fire near the boundary); storing reminders as outbox events (the outbox is for
state-change side-effects, not future timers).

### D10 — Producer-side `BadgeAwarded` (024) and `AnnouncementPosted` (022) events added by this slice
**Decision.** 024 currently awards badges via a worker subscriber and 022 stores announcements, but
neither emits an outbox event. This slice adds one event each (`BadgeAwarded`, `AnnouncementPosted`) so
the subscriber can consume them — the minimal wiring that keeps notifications a single-owner consumer
rather than a thing producers call. An announcement targets the **whole organization or one course's
enrolled learners** (resolved via `EnrollmentsService`); fan-out is one notification per recipient,
idempotent per `(announcement, recipient)` (FR-002, Clarification).
**Rationale.** Art. XIV requires producers to emit events, not call other features; emitting one event
each is the minimal correct wiring, consistent with the existing producer pattern (`appendToOutbox` in a
tx).
**Alternatives rejected.** Calling `notify()` from 024/022 directly (scatters notification logic, breaks
single-owner); cohort/segment targeting (out of scope per Clarification).

### D11 — `POST /v1/announcements` carries `Idempotency-Key` and writes append-only audit
**Decision.** The author route is non-idempotent fan-out, so it requires an `Idempotency-Key` (Art. X)
and writes an append-only `AuditRecord` (`action: announcement.sent`) through the existing
`AUDIT_RECORD` port / `audit_log` (Art. II/IX). A `PUT` preferences attempt to mute a **required**
category returns **409** (non-mutable), rather than silently dropping it.
**Rationale.** Makes the always-on-service-message invariant explicit and testable at the boundary
(FR-004); reuses the existing append-only audit rather than a new table.
**Alternatives rejected.** Silently ignoring a required-category mute (hides a client bug); a new audit
table (the append-only `audit_log` already exists).

### D12 — Device push tokens registered by mobile (032); push skipped when no active token
**Decision.** A `PushToken` set is populated by an authenticated registration the mobile app (032)
calls; the push channel sends to each active token and prunes tokens the provider reports invalid (via
D8 feedback). With no active token, push is a no-op (not a failure).
**Rationale.** 032 owns registration; 033 owns send + lifecycle; a missing device is not a delivery
failure (FR-003).
**Alternatives rejected.** Storing tokens on the account aggregate (couples mobile into users/auth);
failing the push attempt when no token exists.

## Open follow-ups (carried, not blocking)
- Per-user / per-org override of reminder lead times (fixed at 24h + 1h this release, FR-009).
- Finer announcement cohort/segment targeting beyond org / single-course (D10, Clarification).
- A digest/batching channel (e.g. daily summary email) to reduce volume.
- The concrete email/push vendor behind `NotifierPort` (default `LoggingNotifier` until provisioned, D2).
- SMS / WhatsApp channels (India-market) as additional `NotifierPort` adapters when a consent purpose and
  provider exist.
