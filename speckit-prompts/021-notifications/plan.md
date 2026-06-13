Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build a `notifications` module organized by business capability (Art. XII), sitting behind a single
`NotifierPort` with independent per-channel adapters (email / push / in-app) and a delivery-status
store. The module is the sole outbox subscriber that turns domain events into notifications (Art. XIV):
it consumes `CoursePublished`, `LearnerEnrolled`, `GradeCalculated`, `CertificateIssued`, and
assessment-deadline ticks, fans them out to the recipient's enabled channels honoring per-event-type
preferences, renders localized templates (Art. XV), and tracks delivery with bounded retry, a
suppression list, and deliverability feedback (bounce/complaint) ingested via 028. Ship a notification
center UI (web) + device-push wiring (mobile) consuming the generated client.

Constitution Check (Gate 1 — pre-Phase 0): confirms compliance with Art. VII (notification fan-out and
per-channel send are idempotent, retry-safe, DLQ-backed jobs off the request path; dedup by event +
recipient + channel), Art. XIV (single subscriber owner — only this module turns those outbox events
into notifications; producing features never call it directly), Art. XV (locale-resolved, timezone-correct
localized templates), Art. XIII (delivery-failure, retry-count, queue-lag, and per-channel
success/failure signals), Art. IV (every notification, preference, and suppression entry carries
`tenant_id`, is tenant-filtered, with no cross-tenant or cross-recipient path), Art. V (a person reads
only their own notifications; preference + mark-read are owner-scoped in the application layer; no
PII/contact addresses in logs), Art. VI (consent-gate contact-detail channels; in-app retained where
lawful), Art. VIII (Redis only for dedup/locks/rate windows, never the source of delivery truth), Art. X
(typed errors 403 consent / 409 invalid-state / 422 validation; `Idempotency-Key` on announcement POST;
pagination on the notification center; `/v1`), Art. XI (OpenAPI-first), Art. XVIII (Zod on inbound
deliverability callbacks). Re-run the identical check at Gate 2 (post-Phase 1) and record any deviation
in Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); notification-center UI is React 19 / RN New Arch.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis + BullMQ, @nestjs/swagger, Zod
  (boundary validation of provider bounce/complaint callbacks), an email-provider adapter, a push-provider
  (FCM/APNs) adapter, and an in-app adapter — all behind `NotifierPort`; `react-i18next` + `@repo/i18n`
  catalogs for localized templates; `@repo/ui-web`/`@repo/ui-native` + TanStack Query v5 for the UI.
- Storage: PostgreSQL — `notification`, `delivery_attempt`, `notification_preference`, `notification_template`,
  `suppression_entry`, `announcement` models; raw SQL for `FOR UPDATE SKIP LOCKED` queue picking and the
  hot unread-count + notification-center list queries; templates may be seeded rows or catalog-backed.
- Testing: Vitest — unit (preference-resolution, required-vs-optional gating, template rendering with
  locale + timezone, suppression matching, channel-fan-out rules), integration (Prisma repos, raw-SQL
  picker + unread count, email/push/in-app adapters against fakes, outbox subscriber), contract (OpenAPI +
  regenerated `@repo/api-client`, plus the Zod schema for the deliverability callback), async (event→
  notification idempotency, per-channel dedup, retry/backoff, DLQ, missed deadline-reminder ticks), load
  (notification-center list + unread-count p95 under fan-out volume).
- Target Platform: api (notification center, preferences, announcements) + worker (event-subscriber /
  channel-send / reminder-scheduler modes); shared notification-center UI + mobile push.
- Project Type: SpecKit "Web application" structure — `apps/api` + `apps/worker` + `packages/*`; this is a
  backend-first feature that ships a notification-center component into `@repo/ui-web`/`@repo/ui-native`
  and device-push wiring into `apps/mobile` (the 4-app monorepo extension), adding no new app shell of its own.
- Performance Goals: 95% of notifications reach every enabled channel within 60 s of the event;
  event→notification fan-out adds < 50 ms to the triggering action (fully off the request path); p95
  notification-center list + unread-count < 200 ms.
- Constraints: tenant + recipient isolation (IV) on every record; consent gate (VI) on contact-detail
  channels; append-only audit (II/IX) on announcement send and suppression add/clear; `Idempotency-Key` (X)
  on announcement POST; per-channel dedup on event + recipient + channel; pagination + `/v1` (X); no
  contact addresses or PII in logs; single outbox subscriber (XIV).
- Scale/Scope: tens of thousands of notifications/day/tenant with bursty fan-out (e.g. a published course
  or org-wide announcement); per-recipient preferences and per-address suppression at platform scale;
  bounded retry (default ≥ 3 attempts with increasing delay) before failed.

Design notes:
- data-model.md: `Notification` aggregate (read/unread state) + VOs `NotificationType`, `Channel`,
  `DeliveryStatus`, `LocaleTag`; `DeliveryAttempt` (status machine queued → sent → delivered | failed |
  suppressed), `NotificationPreference` (per type × channel, required vs optional), `NotificationTemplate`
  (type × locale), `SuppressionEntry` (address × channel × reason), `Announcement` entities; invariants
  "at most one notification per recipient per channel per triggering event" and "no send to a suppressed
  address / disabled channel / opted-out optional category"; no new domain events emitted (terminal
  consumer). Prisma models with `tenant_id` + tenant-aware indexes (+ recipient, unread, created-at); soft-delete
  default; reuse 002 migration conventions (no new append-only triggers).
- contracts/: REST in OpenAPI 3.1 — `GET /v1/notifications` (paginated/filtered notification center),
  `GET /v1/notifications/unread-count`, `POST /v1/notifications/:id/read`, `POST /v1/notifications/read-all`,
  `GET/PUT /v1/notifications/preferences`, `POST /v1/announcements` (Idempotency-Key), and the provider
  deliverability callback route (Zod-validated, signature-verified, replay-safe — coordinated with 028).
  Typed errors: 403 consent/authorization, 409 invalid-state (e.g. read of another recipient's item),
  422 validation; regenerate `@repo/api-client`.
- application: use cases `HandleDomainEvent` (resolve recipients + preferences + locale, fan out),
  `SendNotificationOnChannel`, `RecordDeliveryStatus`, `MarkRead`/`MarkAllRead`, `GetNotificationCenter`,
  `GetUnreadCount`, `UpdatePreferences`, `IngestDeliverabilityFeedback`, `SendAnnouncement`; transactional
  boundaries wrap notification + delivery-attempt writes; no HTTP/SQL/provider SDK in use cases (Art. III).
- infrastructure: Prisma repos implementing domain ports; `NotifierPort` with email/push(FCM/APNs)/in-app
  adapters; BullMQ queues `notifications.fanout`, `notifications.send.<channel>`, `notifications.reminders`
  with retry/backoff + DLQ + missed-tick alarms; `@nestjs/schedule` tick for approaching-deadline reminders;
  raw-SQL `SKIP LOCKED` picker + unread-count query; Redis only for per-channel dedup keys, send-rate
  windows, and locks (never source of truth, Art. VIII); outbox subscriber registration as the sole owner.
- presentation: thin controllers; DTOs validated by global ValidationPipe; tenant-scope + recipient-ownership
  guards; `Idempotency-Key` on announcement POST; rate-limit the deliverability callback; never log contact
  addresses or message bodies with PII.
- frontend: a notification-center component in `@repo/ui-web` (bell + unread badge, list, mark-read,
  preferences panel) and `@repo/ui-native` (+ device-push registration in `apps/mobile`) over
  `@repo/api-client` via TanStack Query; design-system styled; localized; timezone-correct timestamps;
  a11y (keyboard, SR-announced unread count + new items, reduced-motion).
- observability: spans for fan-out + per-channel send + callback ingest; log fields notification id +
  tenant + recipient + channel + status (no addresses/PII); SLO signals notification-delivery-failure rate
  (Art. XIII), per-channel send latency, retry counts, DLQ depth, reminder missed-tick, fan-out lag.
- quickstart.md: emit a `LearnerEnrolled` event, watch the subscriber fan out to enabled channels, see
  the in-app item + unread count appear, simulate a bounce callback, and confirm the address is suppressed.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
