# Data Model: Notifications

**Feature ID:** `021-notifications` · plan: `specs/021-notifications/plan.md`

> Scope = the delivered in-app slice (one model). The richer aggregates from the input prompt
> (DeliveryAttempt, Channel, NotificationPreference, NotificationTemplate, SuppressionEntry,
> Announcement) are **documented follow-ups (inferred)** and are listed at the end, not modeled.

## Aggregates & entities

### Notification (aggregate root)
A single in-app message intended for one recipient within one organization.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID (v7) | primary key |
| `tenantId` | UUID | organization scope (Art. IV); maps `tenant_id` |
| `recipientId` | UUID | the account the message is for; maps `recipient_id` |
| `type` | string | notification type / triggering-event category (free-form value) |
| `title` | string | short headline shown in the center |
| `body` | string | summary; defaults to `""` |
| `data` | JSON | optional structured payload; defaults to `{}` |
| `readAt` | DateTime? | null = unread; set = read; maps `read_at` |
| `createdAt` | DateTime | creation time; maps `created_at`; defaults to now |

## Value objects

- **NotificationType** — the category of the triggering event (e.g. `enrolled`, `grade`,
  `certificate`, `deadline`, `announcement`). Modeled as a free-form `string` in this slice (not an
  enum). A constrained enum + localized template binding is a **follow-up**.
- **Read state** — derived from `readAt`: a notification is *unread* iff `readAt IS NULL`.

## Invariants

- **INV-1 (recipient + tenant isolation, Art. IV/V):** a notification is visible only to its
  `recipientId` within its `tenantId`. No read or mutation may touch a notification outside the acting
  principal's `(tenantId, accountId)`. (Enforced in every query; invariant-tested.)
- **INV-2 (unread-count integrity):** the unread count for a recipient equals the number of their
  notifications with `readAt IS NULL`. `markRead`/`markAllRead` only flip `readAt` for currently-unread
  rows (`WHERE read_at IS NULL`), so they are idempotent and cannot decrement below zero.

## Domain events

- **None emitted.** The notification module is a terminal consumer (it is intended to *receive* events,
  not produce them). The outbox→notification subscriber that would consume `LearnerEnrolled`,
  `GradeCalculated`, `CertificateIssued`, `CoursePublished`, and deadline ticks is a **follow-up**.

## Prisma model (as built)

```prisma
/// An in-app notification for a recipient (021). Email/push channels + outbox fan-out are follow-ups.
model Notification {
  id          String    @id @default(uuid(7)) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  recipientId String    @map("recipient_id") @db.Uuid
  type        String
  title       String
  body        String    @default("")
  data        Json      @default("{}")
  readAt      DateTime? @map("read_at")
  createdAt   DateTime  @default(now()) @map("created_at")

  @@index([tenantId, recipientId, readAt])
  @@map("notification")
}
```

## Indexes

- `(tenant_id, recipient_id, read_at)` — serves both hot paths: the notification-center list
  (filter by tenant+recipient, optionally unread) and the unread-count (filter by tenant+recipient
  where `read_at IS NULL`).

## Follow-up entities (NOT modeled in this slice — inferred from `specify.md`)

- **DeliveryAttempt** — one notification × one channel; status machine
  `queued → sent → delivered | failed | suppressed`; attempt count; latest-status time.
- **Channel** — `email | push | in_app`; independently enable/disable per person.
- **NotificationPreference** — per type × channel; required (service) vs optional category.
- **NotificationTemplate** — title/body pattern per type × locale; renders to the recipient's language
  and timezone.
- **SuppressionEntry** — address × channel × reason (hard-bounce / complaint); blocks further sends.
- **Announcement** — admin/instructor-authored message to a defined audience, fanning out to one
  notification per targeted recipient.
