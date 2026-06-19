# Data Model: Notification Delivery & Producer Wiring

**Feature ID:** `033-notifications-wiring` · plan: `specs/033-notifications-wiring/plan.md`

> Extends 021. The shipped `Notification` model (021) is **reused unchanged** for the in-app center; this
> slice adds five tables — `NotificationPreference`, `NotificationTemplate`, `DeliveryAttempt`,
> `SuppressionEntry`, `ReminderSchedule` — and the worker outbox subscriber that fills them. It also
> **reuses** existing models: `UserProfile` (010, channel master-switches + locale/timezone),
> `ProcessedMessage` (003, effectively-once dedup via `runOnce`), `OutboxEvent` (003), `AuditLog` (002,
> announcement-send audit), `Assessment.dueAt` (017, reminder source), and `DiscussionThread
> (kind = "announcement")` (022, the announcement record). Producers gain two new outbox events
> (`BadgeAwarded`, `AnnouncementPosted`). All tenant-scoped (Art. IV); `DeliveryAttempt`/`SuppressionEntry`
> are mutable operational tables (not audit), so no append-only trigger — the announcement-send
> `AuditRecord` reuses the existing append-only `audit_log` (Art. II/IX).

## Entities

### NotificationPreference
A recipient's per-category × per-channel opt-out for **optional** categories. Absence = default-on. The
per-channel master switch (all categories on a channel) is the existing `UserProfile.notifyEmail` /
`notifyPush` / `notifyInApp` (010), not duplicated here.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV); `tenant_id` |
| `recipientId` | UUID | the account; `recipient_id` |
| `category` | string | optional category only (`badges | social | promotional`) |
| `channel` | string | `email | push` (in-app always on) |
| `enabled` | boolean | false = muted on this channel; defaults true |
| `updatedAt` | DateTime (UTC) | `updated_at` |

### NotificationTemplate
The localized title/body pattern for a category in one locale.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID? | null = platform default; non-null = per-org override |
| `category` | string | category the template renders |
| `locale` | string | BCP-47 (e.g. `en`, `hi`) |
| `channel` | string | `in_app | email | push` (channel-specific copy) |
| `titlePattern` | string | ICU pattern; `title_pattern` |
| `bodyPattern` | string | ICU pattern; `body_pattern` |

### DeliveryAttempt
One attempt to deliver one notification on one channel — the per-channel status machine. Linked to the
021 `notification` row (`notificationId`) and the dedup-keyed source event.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | `tenant_id` |
| `recipientId` | UUID | `recipient_id` |
| `notificationId` | UUID? | FK → 021 `notification` (the in-app row); `notification_id` |
| `sourceEventId` | string | the outbox envelope message id (or reminder/announcement key); `source_event_id` |
| `category` | string | category, for the required/optional + preference decision |
| `channel` | string | `in_app | email | push` |
| `status` | string | `queued | sent | delivered | failed | suppressed` |
| `reason` | string? | suppression/failure reason (`no_consent | suppressed_address | hard_bounce | complaint | provider_error`) |
| `address` | string? | rendered destination (email / push token); never logged in cleartext |
| `providerMessageId` | string? | correlates deliverability callbacks; `provider_message_id` |
| `attempts` | int | retry counter; defaults 0 |
| `lastError` | string? | truncated; `last_error` |
| `updatedAt` | DateTime (UTC) | `updated_at` |

### SuppressionEntry
A contact address that must never be delivered to, from a hard bounce or complaint.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | `tenant_id` |
| `channel` | string | `email | push` |
| `address` | string | suppressed destination (hashed in logs) |
| `reason` | string | `hard_bounce | complaint` |
| `createdAt` | DateTime (UTC) | `created_at` |

### ReminderSchedule
A future-dated reminder derived from an assessment due date. The schedule row + `firedAt` make both the
planning and firing ticks idempotent.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | `tenant_id` |
| `recipientId` | UUID | learner; `recipient_id` |
| `assessmentId` | UUID | the due-dated assessment (017); `assessment_id` |
| `dueAt` | DateTime (UTC) | the captured due date; `due_at` |
| `leadTime` | string | `h24 | h1` (fixed lead times); `lead_time` |
| `fireAt` | DateTime (UTC) | `dueAt − lead`; `fire_at` |
| `firedAt` | DateTime? | set when the reminder notification is raised; `fired_at` |

## Value objects

- **NotificationCategory** — classifies a notification type into one of:
  `security_account`, `certificates_grades`, `enrollment_deadlines`, `announcements` (**required**,
  non-mutable) and `badges`, `social`, `promotional` (**optional**, mutable). The required-set is a
  domain constant; `isRequired(category)` drives `PreferenceResolver`.
- **Channel** — `in_app | email | push`; each delivered and tracked independently. Per-channel master
  switch reuses `UserProfile.notify{InApp,Email,Push}`.
- **DeliveryStatus** — `queued | sent | delivered | failed | suppressed`; legal transitions
  `queued→sent`, `sent→delivered|failed`, `queued→suppressed`.
- **LeadTime** — `h24 (24h) | h1 (1h)`; fixed defaults, no override this release (FR-009).

## Read models

- **PreferenceMatrix** — `{ category, channel, enabled, required }[]` for a recipient; required rows are
  always `enabled=true, required=true` (non-mutable), optional rows reflect stored preferences
  (default-on), intersected with the `UserProfile` per-channel master switch.
- **DeliveryLog** (operator) — a notification's per-channel `DeliveryAttempt[]` statuses; the operability
  view behind SC / Art. XIII.

## Invariants

- **INV-1 (event→notification at-most-once, FR-001/FR-010):** the subscriber wraps each event in
  `runOnce(envelopeMessageId, 'notifications', …)` which inserts a `ProcessedMessage` (P2002 swallowed);
  a redelivered/retried envelope is a no-op — no duplicate notification, no duplicate sends (SC-001). The
  reminder/announcement paths derive a deterministic `sourceEventId`
  (`reminder:{assessmentId}:{leadTime}:{recipientId}` / `announcement:{threadId}:{recipientId}`) for the
  same guarantee.
- **INV-2 (in-app never blocked, FR-003):** the in-app `notification` row + its `DeliveryAttempt` are
  committed before any external channel is enqueued; an email/push failure records a failed attempt and
  never deletes or fails the in-app notification (SC-001).
- **INV-3 (required categories always delivered, FR-004):** `PreferenceResolver` returns `true` for any
  required category regardless of stored preference; a `NotificationPreference` row is never persisted for
  a required category, and a `PUT` that tries to mute one is rejected (409) — it cannot be muted (SC-003).
- **INV-4 (consent-gated contact channels, FR-008):** an email/push attempt is sent only when
  `ConsentService.isGranted(tenant, recipient, 'contact_details')` is true; otherwise the attempt is
  `suppressed (no_consent)` and nothing leaves the system (SC-004).
- **INV-5 (no delivery to a suppressed address, FR-007):** before any email/push send the channel checks
  `SuppressionEntry (tenant, channel, address)`; a match yields a `suppressed (suppressed_address)`
  attempt, never a send (SC-004).
- **INV-6 (reminder fires once per lead, FR-009/FR-010):** unique
  `(tenant_id, recipient_id, assessment_id, lead_time)` on `ReminderSchedule`; the firing tick only
  raises the notification when `firedAt IS NULL` (claimed via `FOR UPDATE SKIP LOCKED`), then stamps it —
  re-running the planning tick or re-claiming never double-notifies (SC-002).
- **INV-7 (announcement fan-out idempotent, FR-010):** `POST /v1/announcements` is idempotent per
  `Idempotency-Key`; per-recipient fan-out reuses INV-1's deterministic `sourceEventId`, so a retried
  send produces no duplicate notification.
- **INV-8 (tenant + recipient isolation, FR-011, Art. IV/V):** every new row carries `tenant_id`; every
  read, send, suppression check, preference resolve, and reminder claim filters by tenant (and recipient
  where applicable); no cross-org / cross-recipient delivery path (SC-005). Invariant-tested.

## Domain events

- **Consumed (no business change in 015/019/020):** `LearnerEnrolled` (015, payload
  `{ enrollmentId, courseId, learnerId }`), `GradeCalculated` (019/submissions,
  `{ score, maxScore, … }`), `CertificateIssued` (020, `{ certificateId, courseId, learnerId }`). The
  subscriber maps each to a `category` + `notificationType` + recipient.
- **Added by this slice (producers emit; subscriber consumes):**
  - **BadgeAwarded** (024) — appended to the outbox when `GamificationService.award` writes a badge
    award; payload `{ learnerId, badge, sourceType, sourceId }` → `badges` (optional) notification.
  - **AnnouncementPosted** (022) — appended when a `DiscussionThread (kind="announcement")` is posted;
    payload `{ announcementId, audienceType, courseId? }` → `announcements` (required) fan-out.
- **Deadline reminders** are raised by the scheduler's firing tick (not an outbox event) — a future timer,
  not a state-change side-effect.
- **Emitted by notifications:** none new — notifications are a terminal consumer. *(A
  `NotificationDelivered`/`Failed` outbox event is a follow-up only if a downstream consumer needs it.
  (inferred))*

## Prisma models

```prisma
/// 033 — per-recipient opt-out for OPTIONAL categories on a contact channel (in-app always on; the
/// per-channel master switch is UserProfile.notify{Email,Push,InApp}).
model NotificationPreference {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  recipientId String   @map("recipient_id") @db.Uuid
  category    String
  channel     String
  enabled     Boolean  @default(true)
  updatedAt   DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, recipientId, category, channel])
  @@map("notification_preference")
}

/// 033 — localized title/body pattern per category × locale × channel (tenant_id NULL = platform default).
model NotificationTemplate {
  id           String  @id @default(uuid(7)) @db.Uuid
  tenantId     String? @map("tenant_id") @db.Uuid
  category     String
  locale       String
  channel      String
  titlePattern String  @map("title_pattern")
  bodyPattern  String  @map("body_pattern")

  @@unique([tenantId, category, locale, channel])
  @@map("notification_template")
}

/// 033 — per-channel delivery attempt with a status machine + bounded retry.
model DeliveryAttempt {
  id                String   @id @default(uuid(7)) @db.Uuid
  tenantId          String   @map("tenant_id") @db.Uuid
  recipientId       String   @map("recipient_id") @db.Uuid
  notificationId    String?  @map("notification_id") @db.Uuid
  sourceEventId     String   @map("source_event_id")
  category          String
  channel           String
  status            String   @default("queued")
  reason            String?
  address           String?
  providerMessageId String?  @map("provider_message_id")
  attempts          Int      @default(0)
  lastError         String?  @map("last_error")
  updatedAt         DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, recipientId, sourceEventId, channel])
  @@index([tenantId, status, channel])
  @@index([tenantId, providerMessageId])
  @@map("delivery_attempt")
}

/// 033 — suppression of hard-bounced / complained contact addresses.
model SuppressionEntry {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  channel   String
  address   String
  reason    String
  createdAt DateTime @default(now()) @map("created_at")

  @@unique([tenantId, channel, address])
  @@map("suppression_entry")
}

/// 033 — pre-scheduled 24h/1h reminder derived from an assessment due date.
model ReminderSchedule {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  recipientId  String    @map("recipient_id") @db.Uuid
  assessmentId String    @map("assessment_id") @db.Uuid
  dueAt        DateTime  @map("due_at")
  leadTime     String    @map("lead_time")
  fireAt       DateTime  @map("fire_at")
  firedAt      DateTime? @map("fired_at")

  @@unique([tenantId, recipientId, assessmentId, leadTime])
  @@index([tenantId, firedAt, fireAt])
  @@map("reminder_schedule")
}
```

## Indexes

- `NotificationPreference (tenant_id, recipient_id, category, channel)` unique — preference resolve.
- `NotificationTemplate (tenant_id, category, locale, channel)` unique — lookup with platform-default
  (`tenant_id = NULL`) fallback.
- `DeliveryAttempt (tenant_id, recipient_id, source_event_id, channel)` unique — at-most-one attempt per
  channel per event per recipient (the dedup anchor, INV-1); `(tenant_id, status, channel)` —
  operator/SLO scan of failed/queued; `(tenant_id, provider_message_id)` — callback correlation (D8).
- `SuppressionEntry (tenant_id, channel, address)` unique — suppression check before send (INV-5).
- `ReminderSchedule (tenant_id, recipient_id, assessment_id, lead_time)` unique — once-per-lead (INV-6);
  `(tenant_id, fired_at, fire_at)` — the planner/firing claim scan.

## Migration notes

- One Prisma migration adds the five tables above; the 021 `notification` table is **unchanged** (no data
  migration), and 010/017/022 models are reused as-is. Seed platform-default `NotificationTemplate` rows
  (`tenant_id = NULL`) for each category × `en`/`hi` × channel.
- **Append-only (Art. II/IX):** no new append-only triggers — `delivery_attempt` advances status and
  `suppression_entry` is operational state. The announcement-send `AuditRecord` reuses the existing
  append-only `audit_log` via the `AUDIT_RECORD` port.
- The contact-channel consent purpose `contact_details` already exists in the 009 catalogue; no new
  purpose is registered (the subscriber resolves it via `ConsentService.isGranted`).
- Producer migrations: none — `BadgeAwarded` (024) and `AnnouncementPosted` (022) are appended to the
  existing `outbox_event` table from within the producers' existing transactional writes.
