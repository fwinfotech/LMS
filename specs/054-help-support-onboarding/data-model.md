# Data Model: Help, Support & Onboarding

**Feature ID:** `054-help-support-onboarding`

Every table is tenant-scoped (Art. IV): it carries `tenant_id` and every query filters by it. New tables
follow the existing conventions (`uuid(7)` PKs, `@map` snake_case, `createdAt`/`updatedAt`, soft-delete
`deletedAt` where mutable content lives). Audit/append-only is honored via the shared `AUDIT_RECORD`
port (no new audit table — D8) and the outbox is reused (no new outbox table — D7).

## Entities

### HelpCategory
A named grouping that organizes help articles for browsing (FR-001/002).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `slug` | string | stable, tenant-unique handle for browse URLs |
| `name` | string | localized display handled at the translation level / i18n bundle |
| `sortOrder` | int | ascending display order |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete (Art. IX) |

### HelpArticle
An authored piece of guidance belonging to one organization, in a category, with a published/​
unpublished state (FR-001). The language-neutral parent; localized text lives in `HelpArticleTranslation`
(D4).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `categoryId` | UUID | FK → HelpCategory |
| `slug` | string | tenant-unique handle |
| `status` | enum `draft` \| `published` | readers see only `published` (D3) |
| `sortOrder` | int | order within category |
| `publishedAt` | timestamp (UTC)? | set on first publish; null while draft |
| `authorId` | UUID | staff account that authored it |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete |

### HelpArticleTranslation
The localized title/body of an article for one locale (D4, FR-003).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (denormalized for tenant-aware index) |
| `articleId` | UUID | FK → HelpArticle |
| `locale` | string | `en` \| `hi` (BCP-47 short tag) |
| `title` | string | localized title |
| `body` | text | localized body (markdown/rich text) |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

### FaqEntry
A curated, ordered question/answer pair surfaced prominently to readers (FR-004). Localized question/
answer per locale; may be drawn from or distinct from full articles.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `locale` | string | `en` \| `hi` |
| `question` | string | |
| `answer` | text | |
| `sortOrder` | int | ascending display order |
| `published` | bool | drafts hidden from readers |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete |

### SupportTicket
A request for help raised by one person within one organization (FR-005/006/008).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `requesterId` | UUID | account that opened the ticket (owner) |
| `subject` | string | |
| `description` | text | text-only at launch (D13) |
| `category` | enum `account` \| `billing` \| `content` \| `technical` \| `other` | ticket category (FR-005/007) |
| `status` | enum `new` \| `open` \| `pending` \| `resolved` \| `closed` | lifecycle (D5) |
| `assigneeId` | UUID? | assigned support agent (FR-008) |
| `openedAt` | timestamp (UTC) | when opened (FR-005); = createdAt |
| `lastActivityAt` | timestamp (UTC) | bumped on each reply/transition for queue sort |
| `createdAt` / `updatedAt` | timestamp (UTC) | |
| `deletedAt` | timestamp (UTC)? | soft-delete |

### TicketReply
A single message on a ticket's thread, in chronological order (FR-006/009).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `ticketId` | UUID | FK → SupportTicket |
| `authorId` | UUID | requester or support agent |
| `authorRole` | enum `requester` \| `staff` | drives audit + notification target |
| `body` | text | text-only (D13) |
| `createdAt` | timestamp (UTC) | chronological order key; immutable |

### OnboardingState
The only persisted onboarding row — one per (tenant, learner) — holding dismissal. Step done-state is
**computed on read** from existing signals (D9, FR-011); it is not stored here.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `learnerId` | UUID | the learner |
| `dismissedAt` | timestamp (UTC)? | set when the learner dismisses a completed checklist |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

### FeedbackItem
A suggestion, praise, or complaint, recorded for team review in a read-only list — no assignee, no
status lifecycle, no SLA (D10, FR-012/018).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `authorId` | UUID | who submitted it |
| `kind` | enum `suggestion` \| `praise` \| `complaint` | |
| `message` | text | text-only |
| `createdAt` | timestamp (UTC) | immutable; read-only thereafter |

## Value objects

- **TicketStatus** — `new` | `open` | `pending` | `resolved` | `closed` with a transition table (D5).
  Allowed: `new→open`, `new→closed`, `open→pending`, `open→resolved`, `pending→open`, `pending→resolved`,
  `resolved→closed`, `resolved→open` (re-open on requester reply), and a staff `closed→open` re-open.
  Any other move raises `InvalidTicketTransitionError` (→ 409). `closed` is never reached by an unrelated
  action (FR-009).
- **TicketCategory** / **FeedbackKind** — closed enums validated at the boundary (Art. XVIII).
- **OnboardingStep** — `{ key, done }` where `key ∈ ONBOARDING_STEPS` (a fixed ordered constant) and
  `done` is derived on read (D9). Not persisted.
- **Locale** — `en` | `hi`, resolved at the boundary (Art. XV); selects a translation with `en` fallback.

## Read models

- **HelpSearchResult** — `{ articleId, slug, categoryId, title, snippet, locale }[]` from a keyword
  query over the reader's locale (with fallback), filtered to `published` + non-deleted in the viewer's
  tenant; empty array drives the empty state (FR-002, SC-001).
- **OnboardingChecklist** — computed on read: `{ steps: OnboardingStep[], complete: boolean,
  dismissed: boolean }`, where each `done` is derived from profile completeness (010),
  `EnrollmentsService.isEnrolled` / enrollment count (015), and lesson completion via
  `ProgressService.computeFor` (016); `complete` is all-steps-done; `dismissed` from `OnboardingState`
  (FR-011, SC-006).
- **TicketQueueRow** — `{ id, requesterId, requesterName, subject, category, status, assigneeId,
  assigneeName, lastActivityAt }` for the admin queue, paged/filtered by status/category/assignee
  (FR-007). Requester/assignee names resolved via the `users` member directory (010), tenant-scoped.
- **MyTicketRow** — the requester's own list: `{ id, subject, category, status, lastActivityAt }`
  (FR-006), strictly `requesterId == actor` within tenant.

## Invariants

- **Tenant isolation** — every read/write filters by `tenantId`; a query under another tenant sees 0
  rows (Art. IV; SC-003). No cross-tenant path exists for articles, tickets, queue, feedback, or
  onboarding.
- **Requester-scoped ticket access** — a non-staff actor may read/reply to a ticket only if
  `requesterId == actor.accountId`; otherwise `TicketForbiddenError` (→ 403). Staff (`atLeast org_admin`,
  or a support-agent capability) may access the whole org queue (FR-006, SC-003).
- **Sensible status transitions** — `SupportTicket.status` only moves along the `TicketStatus` table; a
  `closed` ticket is not silently re-opened by an unrelated action (FR-009). *Invariant-gated.*
- **Reader sees only published** — reader article/FAQ queries always filter `status = 'published'` /
  `published = true` and `deletedAt IS NULL`; drafts/unpublished edits are never returned (FR-001).
- **Chronological thread** — `TicketReply` rows are immutable and ordered by `createdAt` ascending;
  replies are never reordered or edited (FR-009).
- **Feedback is fire-and-forget** — a `FeedbackItem` has no assignee/status columns and never appears in
  any ticket-queue query (FR-018).
- **Onboarding done-state is derived, never asserted by the client** — step completion is computed from
  existing signals on read; the client cannot mark a step done (FR-011, SC-006). Only `dismissedAt` is
  writable, and only once the checklist is complete.

## Domain events

- **TicketUpdated** — appended to the reused 003 transactional outbox via `appendToOutbox` in the same
  transaction as a staff reply / assignment / status change. Payload: `{ ticketId, requesterId,
  changeKind: 'reply' | 'assigned' | 'status', toStatus?, assigneeId? }` (ids only, no PII). Single
  owner (this feature). Forward-compatibility surface for 033's outbox→notification subscriber; in-app
  delivery today is the direct `NotificationsService.notify()` call, not this event (D7).

*No `ArticlePublished`/`FeedbackSubmitted` events in this release — no consumer needs them; publish and
feedback write only an audit record / row (D8/D10).*

## Prisma model

```prisma
enum HelpArticleStatus { draft published }
enum TicketCategory   { account billing content technical other }
enum TicketStatus     { new open pending resolved closed }
enum TicketAuthorRole { requester staff }
enum FeedbackKind     { suggestion praise complaint }

model HelpCategory {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  slug      String
  name      String
  sortOrder Int       @default(0) @map("sort_order")
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  @@unique([tenantId, slug])
  @@index([tenantId, sortOrder])
  @@map("help_category")
}

model HelpArticle {
  id          String            @id @default(uuid(7)) @db.Uuid
  tenantId    String            @map("tenant_id") @db.Uuid
  categoryId  String            @map("category_id") @db.Uuid
  slug        String
  status      HelpArticleStatus @default(draft)
  sortOrder   Int               @default(0) @map("sort_order")
  publishedAt DateTime?         @map("published_at")
  authorId    String            @map("author_id") @db.Uuid
  createdAt   DateTime          @default(now()) @map("created_at")
  updatedAt   DateTime          @updatedAt @map("updated_at")
  deletedAt   DateTime?         @map("deleted_at")

  @@unique([tenantId, slug])
  @@index([tenantId, categoryId, status])
  @@index([tenantId, status, sortOrder])
  @@map("help_article")
}

model HelpArticleTranslation {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  articleId String   @map("article_id") @db.Uuid
  locale    String   @db.VarChar(8)
  title     String
  body      String
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  @@unique([articleId, locale])
  @@index([tenantId, locale])
  @@map("help_article_translation")
}

model FaqEntry {
  id        String    @id @default(uuid(7)) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  locale    String    @db.VarChar(8)
  question  String
  answer    String
  sortOrder Int       @default(0) @map("sort_order")
  published Boolean   @default(true)
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  @@index([tenantId, locale, published, sortOrder])
  @@map("faq_entry")
}

model SupportTicket {
  id             String         @id @default(uuid(7)) @db.Uuid
  tenantId       String         @map("tenant_id") @db.Uuid
  requesterId    String         @map("requester_id") @db.Uuid
  subject        String
  description    String
  category       TicketCategory @default(other)
  status         TicketStatus   @default(new)
  assigneeId     String?        @map("assignee_id") @db.Uuid
  openedAt       DateTime       @default(now()) @map("opened_at")
  lastActivityAt DateTime       @default(now()) @map("last_activity_at")
  createdAt      DateTime       @default(now()) @map("created_at")
  updatedAt      DateTime       @updatedAt @map("updated_at")
  deletedAt      DateTime?      @map("deleted_at")

  @@index([tenantId, requesterId, lastActivityAt])
  @@index([tenantId, status, lastActivityAt])
  @@index([tenantId, assigneeId, status])
  @@map("support_ticket")
}

model TicketReply {
  id         String          @id @default(uuid(7)) @db.Uuid
  tenantId   String          @map("tenant_id") @db.Uuid
  ticketId   String          @map("ticket_id") @db.Uuid
  authorId   String          @map("author_id") @db.Uuid
  authorRole TicketAuthorRole @map("author_role")
  body       String
  createdAt  DateTime        @default(now()) @map("created_at")

  @@index([tenantId, ticketId, createdAt])
  @@map("ticket_reply")
}

model OnboardingState {
  id          String    @id @default(uuid(7)) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  learnerId   String    @map("learner_id") @db.Uuid
  dismissedAt DateTime? @map("dismissed_at")
  createdAt   DateTime  @default(now()) @map("created_at")
  updatedAt   DateTime  @updatedAt @map("updated_at")

  @@unique([tenantId, learnerId])
  @@map("onboarding_state")
}

model FeedbackItem {
  id        String       @id @default(uuid(7)) @db.Uuid
  tenantId  String       @map("tenant_id") @db.Uuid
  authorId  String       @map("author_id") @db.Uuid
  kind      FeedbackKind
  message   String
  createdAt DateTime     @default(now()) @map("created_at")

  @@index([tenantId, createdAt])
  @@map("feedback_item")
}
```

## Indexes

- `help_category` — `@@unique([tenantId, slug])`, `@@index([tenantId, sortOrder])` for ordered browse.
- `help_article` — `@@unique([tenantId, slug])`; `@@index([tenantId, categoryId, status])` for
  category browse; `@@index([tenantId, status, sortOrder])` for published listing.
- `help_article_translation` — `@@unique([articleId, locale])` (one translation per locale);
  `@@index([tenantId, locale])` for locale-scoped reads.
- `faq_entry` — `@@index([tenantId, locale, published, sortOrder])` for the curated ordered list.
- `support_ticket` — `@@index([tenantId, requesterId, lastActivityAt])` (my-tickets),
  `@@index([tenantId, status, lastActivityAt])` (queue by status), `@@index([tenantId, assigneeId, status])`
  (queue by assignee). All tenant-aware (Art. IV).
- `ticket_reply` — `@@index([tenantId, ticketId, createdAt])` for the chronological thread.
- `onboarding_state` — `@@unique([tenantId, learnerId])` (one row per learner).
- `feedback_item` — `@@index([tenantId, createdAt])` for the read-only list.

## Migration notes

- One Prisma migration adds the nine tables + four enums above. No changes to existing tables.
- **No new audit table** — sensitive staff actions write through the existing `AUDIT_RECORD` /
  `AuditRecordPort` hash-chained adapter (025); `prisma/migrations-extra/append_only.sql` already covers
  `audit_log` (Art. II/IX) and needs no edit for this feature.
- **No new outbox table** — `TicketUpdated` reuses the 003 `outbox_event` table via `appendToOutbox`.
- Help-center keyword search uses `ILIKE` over `title`/`body` at launch; a GIN/`tsvector` full-text
  index is a documented follow-up (D3) if reader volume demands it — added then via a `migrations-extra`
  raw-SQL index (Art. IX hot-query path) without changing the Prisma model.
- All mutable content tables default to **soft-delete** (`deletedAt`) per Art. IX; `ticket_reply` and
  `feedback_item` are append-only by nature (immutable rows, no `deletedAt`).
