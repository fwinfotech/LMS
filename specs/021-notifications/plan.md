# Implementation Plan: Notifications

**Feature ID:** `021-notifications`
**Inputs:** `speckit-prompts/021-notifications/plan.md` · spec: `specs/021-notifications/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). (Notification-center UI in React 19 /
  RN New Arch is a **follow-up**; no UI shipped in this slice.)
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (`Clock`, `IdGenerator`). *(As built — the multi-channel deps from the input
  prompt: Redis/BullMQ, Zod boundary callbacks, email/push/in-app adapters behind a `NotifierPort`,
  `react-i18next`/`@repo/i18n`, `@repo/ui-*` + TanStack Query — are **not used in this slice; follow-ups**.)*
- **Storage:** PostgreSQL — a single `notification` model (id, `tenant_id`, `recipient_id`, type, title,
  body, data JSON, `read_at`, `created_at`). Reads/writes via the Prisma client; no raw SQL.
  *(The `delivery_attempt`, `notification_preference`, `notification_template`, `suppression_entry`,
  `announcement` models and `FOR UPDATE SKIP LOCKED` picker described in the input are **follow-ups**.)*
- **Testing:** Vitest — integration + invariant against local Postgres (deliver/list/count/mark-read
  happy path; recipient + tenant isolation). *(Unit template-rendering / preference-resolution /
  suppression-matching and contract/async/load suites from the input apply to the **follow-up** slice.)*
- **Target Platform:** api. *(worker event-subscriber/channel-send/reminder modes and web/mobile
  notification-center UI are **follow-ups**.)*
- **Project Type:** SpecKit "Web application" structure — backend-only contribution in this slice
  (`apps/api/src/modules/notifications`), single-file module. No new app shell; no `@repo/ui-*` or
  `apps/mobile` changes here.
- **Performance Goals:** notification-center list and unread-count are simple tenant+recipient-indexed
  reads (target p95 < 200 ms). *(60-second cross-channel delivery and < 50 ms fan-out off the request
  path are **follow-up** goals once the outbox subscriber + channels exist.)*
- **Constraints:** tenant + recipient isolation (Art. IV/V) on every record and every query; `/v1`
  routing; thin controller behind `JwtAuthGuard`; mark-read/read-all are owner-scoped and idempotent;
  no PII in logs. *(Consent-gate of contact channels (VI), `Idempotency-Key` on announcement POST,
  append-only audit on announcement/suppression, and single outbox subscriber (XIV) are **follow-ups**.)*
- **Scale/Scope:** designed for tens of thousands of notifications/day/tenant; in this slice volume is
  effectively zero until producing features call the delivery surface (a documented follow-up). List
  capped at 100 most-recent rows (no cursor pagination yet — follow-up).

## Constitution Check

- [x] Gate 1 (pre-research): no violations for the delivered in-app slice. Multi-channel/outbox/
  localized-template/preference/suppression/announcement obligations (Art. VI, VII, XIV, XV partial)
  are intentionally deferred and recorded as deviations below.
- [x] Gate 2 (post-design): re-checked. Tenant + recipient isolation (IV/V) enforced in every query;
  `/v1` + typed-error envelope (X) inherited from 001; reads indexed by `(tenant_id, recipient_id,
  read_at)`. Deferrals unchanged.

Compliance notes for the delivered slice:
- **Art. IV/V:** every `notification` row carries `tenant_id` + `recipient_id`; every read and every
  mark-read is filtered by both `tenant_id` and the acting principal's `accountId`. No cross-tenant /
  cross-recipient path. Invariant test asserts this.
- **Art. X:** routes under `/v1`; mutations return 204; inherits the global typed-error envelope and
  `JwtAuthGuard`.
- **Art. XIII:** standard request logging; no contact addresses or PII in notification logs.

## Design notes

- **data-model.md:** single `Notification` aggregate with read/unread state; `NotificationType` as a
  free-form string value; invariant "a notification is visible only to its recipient within its tenant".
  Prisma model with `tenant_id` + `recipient_id` and index `(tenant_id, recipient_id, read_at)` to serve
  both the list and the unread-count hot paths. No new domain events emitted (terminal consumer). The
  richer aggregates (DeliveryAttempt status machine, Preference, Template, SuppressionEntry, Announcement)
  from the input prompt are **documented follow-ups**, not modeled.
- **contracts/:** REST `GET /v1/notifications` (recipient's center, optional `?unread=true` filter),
  `GET /v1/notifications/unread-count`, `POST /v1/notifications/:id/read` (204), `POST
  /v1/notifications/read-all` (204), all behind `JwtAuthGuard`. *(`GET/PUT /v1/notifications/preferences`,
  `POST /v1/announcements` with `Idempotency-Key`, and the Zod-validated provider deliverability callback
  are **follow-ups**.)* Regenerate `@repo/api-client`.
- **application:** `NotificationsService` with `notify` (create), `listMine`, `unreadCount`, `markRead`,
  `markAllRead`. `Clock` + `IdGenerator` injected for deterministic time/id (Art. III). The exported
  `notify(NotifyInput)` is the single delivery surface other features call. *(Use cases `HandleDomainEvent`,
  `SendNotificationOnChannel`, `RecordDeliveryStatus`, `UpdatePreferences`, `IngestDeliverabilityFeedback`,
  `SendAnnouncement` from the input are **follow-ups**.)*
- **infrastructure:** direct Prisma client access (`getClient('primary')`) within the service — a
  deliberate single-file simplification for this small slice (see Complexity Tracking). *(A `NotifierPort`
  with email/push/in-app adapters, BullMQ queues `notifications.fanout` / `notifications.send.<channel>` /
  `notifications.reminders`, a `SKIP LOCKED` picker, Redis dedup/rate windows, `@nestjs/schedule`
  reminder ticks, and outbox-subscriber registration are **follow-ups**.)*
- **presentation:** thin `NotificationsController` under `JwtAuthGuard`; `@CurrentUser()` supplies the
  recipient principal; mutations `@HttpCode(204)`. No request bodies (mark-read identified by path param).
- **frontend:** **none in this slice.** A notification-center component (bell + unread badge, list,
  mark-read) in `@repo/ui-web` / `@repo/ui-native` and device-push registration in `apps/mobile`
  over `@repo/api-client` via TanStack Query are **follow-ups**.
- **observability:** standard request spans/logs; log fields limited to notification id + tenant +
  recipient + type + read-state (no addresses / no PII). *(Fan-out lag, per-channel send latency, retry
  counts, DLQ depth, reminder missed-tick are **follow-up** SLO signals.)*
- **quickstart.md:** call the delivery surface for a recipient, then list / count-unread / mark-read /
  read-all over `/v1` and confirm tenant + recipient isolation.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Single-file module (service + controller + `NotifyInput` co-located in `notifications.module.ts`); no separate domain/app/infra/presentation folders | The delivered slice is a thin in-app surface (one model, four read/mark routes, one create method); full hexagonal layering would add files without rules to host | A multi-folder clean-architecture layout was rejected as over-engineering for a slice with no domain logic beyond CRUD; matches the "single-file module for the small ones" pattern used across 014–024 |
| Direct Prisma client (`getClient('primary')`) in the service rather than a repository behind a domain port (Art. XII) | Same thin-slice rationale; no second adapter exists to justify the port | Introducing a `NotificationRepository` port now would be indirection without a second implementation; deferred until the multi-channel slice needs it |
| Multi-channel delivery, per-channel preferences, localized templates, delivery-attempt tracking + bounded retry, suppression list, deliverability callbacks, admin announcements, and the outbox→notification subscriber (Art. VI/VII/XIV/XV partial) are **not built** | The input prompt's full vision is large; the MVP in-app center is independently shippable and testable per the spec's P1/P2 | Building all channels + outbox up front was rejected to ship a viable MVP first; every deferred piece is enumerated as a follow-up in spec.md and the build-progress memory |
| No producer wires `notify()` yet (the surface is exported but uncalled) | This slice establishes the single owner; wiring producers (enrolled/grade/certificate/deadline events) is the next increment | Wiring producers without the outbox subscriber would scatter calls across modules, violating the single-owner intent (Art. XIV); deferred to the outbox-subscriber follow-up |
