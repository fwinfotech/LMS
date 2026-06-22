# Phase 1 Data Model: Notifications & Reminders (016)

**Migration**: additive only — `packages/database/prisma/migrations/20260612100000_notifications/`
(after billing `…090000_billing`). **No existing model is rewritten.** Additions: 2 models, 3
new enums, 1 new value on the existing `RetentionDataClass` enum, plus back-relations on
`Organization` (and optionally `Meeting`/`MediaSession` for convenience — additive relation
fields only). All declarative — no `migrations-extra` constraint is required (the dedupe-key
unique index is expressible in the schema).

References the existing schema at `packages/database/prisma/schema.prisma`. Conventions copied
from the existing models (uuid PKs, `organizationId` tenant column + back-relation, `createdAt`/
`updatedAt`, `@@unique` idempotency keys, `@@index` on tenant + query columns).

---

## 1. New enums

### `NotificationChannel`
Channel-agnostic dimension (FR-001/FR-031). Only `EMAIL` is populated at MVP/V1; `SMS`/`PUSH`
are designed-for V2 (declared so the column + index need no later migration).

```prisma
enum NotificationChannel {
  EMAIL
  SMS   // V2 — designed-for, not delivered now (India DLT compliance is a V2 requirement)
  PUSH  // V2 — designed-for, not delivered now
}
```

### `NotificationKind`
The enumerated notification kinds this feature delivers (spec Key Entities → NotificationType).
Reminder *states* are NOT separate kinds — they are a `state` discriminator on the template
(below); the kind is `MEETING_REMINDER` and the renderer picks the state from the lead-time
offset.

```prisma
enum NotificationKind {
  MEETING_REMINDER          // states: STARTING_SOON | JOIN_NOW (selected by offset)
  MEETING_CANCELLED
  MEETING_RESCHEDULED
  SOMEONE_WAITING           // host alert (coalesced)
  RECORDING_STARTED
  NO_SHOW_FOLLOW_UP
  FEEDBACK_REQUEST
  CERTIFICATE_READY
  BILLING_TRIAL_CONVERTED
  BILLING_TRIAL_LAPSED
  BILLING_PAYMENT_FAILED
  BILLING_PAYMENT_RECEIPT
  BILLING_SUBSCRIPTION_CANCELLED
}
```

### `NotificationDeliveryStatus`
The lifecycle of one delivery-log row.

```prisma
enum NotificationDeliveryStatus {
  RENDERED      // NO-LIVE-SEND: rendered + recorded ("would-send"); the MVP terminal-success state
  SENT          // handed to the live transport (prod path; not reached in dev/tests tonight)
  DEDUPED       // a duplicate logical notification — recorded as a no-op (no second send)
  SUPPRESSED    // not sent (comm preference / stale / missing-template) — reason recorded
  DELIVERED     // provider webhook confirmed delivery (reconciled)
  BOUNCED       // provider webhook reported a bounce
  FAILED        // provider webhook / transport reported a failure
}
```

> Note: `DEDUPED` rows are NOT separate inserts (the unique guard rejects the second insert).
> A de-duplicated attempt is recorded by the service as an audit/no-op observation; the *first*
> row carries the authoritative status. The `DEDUPED` status exists for explicitness if a future
> path wants to persist the no-op observation — at MVP the duplicate simply returns the existing
> row.

### `RetentionDataClass` — additive value (existing enum, lines ~2380)
```prisma
enum RetentionDataClass {
  CHAT
  RECORDING
  FILE
  ATTENDANCE
  AUDIT_LOG
  NOTIFICATION_LOG   // NEW — the delivery log retention class (014 honors via the retention port)
}
```

---

## 2. `NotificationTemplate` — org-configurable, locale + state variant

One row per `(organizationId, kind, state, locale)`. A safe **built-in default** (en + hi)
exists in code for every kind/state — these rows are the org's **overrides**; absence falls back
to the built-in (render order: org row → built-in for locale → built-in English; FR-005/FR-015).
Tenant-isolated (FR-017). Authored by Owner/Admin only.

```prisma
/// NotificationTemplate (feature 016) — an org-owned, tenant-scoped override of a
/// notification's subject+body for one (kind, reminder state, locale). The built-in defaults
/// (en+hi) live in code; a row here OVERRIDES the default for that locale. Selected at render
/// time by kind + state + recipient locale; bounded placeholders are filled by the renderer.
model NotificationTemplate {
  id             String              @id @default(uuid())
  organizationId String // tenant boundary (FR-017)
  kind           NotificationKind
  /// Reminder state discriminator: "STARTING_SOON" | "JOIN_NOW" for MEETING_REMINDER;
  /// "DEFAULT" for every single-state kind. Kept a String (not an enum) so adding a state
  /// is a code change, not a migration.
  state          String              @default("DEFAULT")
  locale         String // "en" | "hi" (the product's two i18n locales)

  subject        String // may contain bounded placeholders ({{meetingTitle}}, …)
  body           String // may contain bounded placeholders; plain text at MVP (rich/HTML = V2)

  updatedByAccountId String // the Admin who last authored it (audit/explainability)
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, kind, state, locale]) // one override per (kind,state,locale) per org (idempotent upsert)
  @@index([organizationId, kind]) // admin list + render lookup
}
```

**Validation rules** (service + DTO):
- `locale ∈ { "en", "hi" }`; `state` valid for the kind (`STARTING_SOON`/`JOIN_NOW` only for
  `MEETING_REMINDER`, else `DEFAULT`).
- `subject`/`body` length-bounded; placeholders must be from the bounded set (unknown
  placeholder → 422 `NOTIFICATION_TEMPLATE_INVALID` with the offending token; never a render
  crash).
- Upsert by the unique key (last validated write wins, the retention-update precedent).

**Alternative shape (noted, not chosen)**: a single row per `(org, kind, state)` with a
`bodyByLocale` JSON (the 012 `ConsentPolicyVersion` pattern). Equivalent; the per-locale-row
shape was chosen for a cleaner "is the hi variant authored?" fallback and simpler admin diffs.

---

## 3. `NotificationLog` — the exactly-once ledger + evidence trail

One row per **logical notification per recipient**, guarded by a **UNIQUE `dedupeKey`**. The row
IS the idempotency record (R4): a second attempt for the same key hits the unique constraint and
no-ops. Stores the **minimum** to prove a send + de-dup + reconcile (FR-002/FR-027); recipient
PII is minimized to a non-reversible `recipientRef` + the non-secret `recipientDisplayName`
(FR-006/R8).

```prisma
/// NotificationLog (feature 016) — the exactly-once delivery ledger + evidence trail. One row
/// per logical notification per recipient; `dedupeKey` is UNIQUE so a re-fired tick / restart /
/// duplicate event / retried webhook never double-sends (FR-003/SC-002). Recipient PII is
/// minimized: `recipientRef` is a non-reversible hash, never the raw address (FR-006). Retention
/// honored via the NOTIFICATION_LOG class (014); legal-hold-aware.
model NotificationLog {
  id             String                     @id @default(uuid())
  organizationId String // tenant boundary (FR-017/SC-011)
  kind           NotificationKind
  channel        NotificationChannel        @default(EMAIL)
  state          String                     @default("DEFAULT") // the rendered reminder state (or DEFAULT)
  locale         String // the resolved recipient locale the body was rendered in

  /// Deterministic exactly-once key (R4): {org}:{kind}:{sourceRef}:{recipientRef}[:{offset}].
  dedupeKey      String                     @unique // THE idempotency guard

  /// What produced this notification (occurrence/recording/certificate/billing-event/arrival).
  /// A free-form composite ref string (e.g. "occurrence:<id>", "recording:<id>", coalesce bucket).
  sourceRef      String

  /// PII-minimized recipient identity (R8). `recipientRef` = sha256(lowercased email) truncated;
  /// `recipientDisplayName` is the already-non-secret display name shown in the admin log.
  recipientRef         String
  recipientDisplayName String?
  /// Optional structured pointer to the org member / guest identity (no raw address).
  recipientAccountId   String?
  recipientGuestId     String?

  status         NotificationDeliveryStatus @default(RENDERED)
  /// A reference to the rendered content (NOT the body itself in clear in operational logs).
  /// Stored here for the admin "what was sent" view; never copied into audit payloads.
  renderedSubject String?
  renderedBody    String?

  /// Provider reconciliation (R9): the transport message id (when a live provider is wired) and
  /// the last applied webhook event marker for idempotent, monotonic status updates.
  providerMessageId String?
  lastWebhookAt     DateTime?

  /// Why a SUPPRESSED/BOUNCED/FAILED row ended where it did (PII-light reason string).
  reason         String?

  correlationId  String // the originating intent's correlation id (Article XIII)
  createdAt      DateTime                   @default(now())
  updatedAt      DateTime                   @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, kind, createdAt]) // admin log list (newest first, filter by kind)
  @@index([organizationId, status])          // filter by status (bounced/suppressed views)
  @@index([providerMessageId])               // webhook match by provider id (O(1))
}
```

**State transitions** (status):
```
RENDERED ──(live transport handoff, prod only)──▶ SENT
RENDERED/SENT ──(webhook: delivered)──▶ DELIVERED
RENDERED/SENT ──(webhook: bounce)────▶ BOUNCED
RENDERED/SENT ──(webhook: failure)───▶ FAILED
(at creation) ──(comm-pref / stale / missing-template)──▶ SUPPRESSED   (terminal, with reason)
(duplicate attempt) ── no new row; existing row unchanged ── recorded as a DEDUPED no-op
```
Webhook updates are **idempotent + monotonic**: an incoming status equal to or "behind" the
current terminal status is a no-op (`WEBHOOK_STALE_EVENT` semantics); an unknown
`providerMessageId` / cross-tenant match creates nothing (FR-024/SC-009).

**Why no separate idempotency table**: the `@@unique([dedupeKey])` on this row is the exactly-once
primitive (mirrors `ReminderScheduleEntry @@unique(occurrenceId, offsetMinutes, channel)` and
`Certificate @@unique(org, session, subject)`).

---

## 4. Reminder lead-time configuration (NO new model)

The org reminder lead-time set is **the existing `OrgMeetingDefaults.reminderOffsetsMinutes`
`Int[]` column** (R2). Feature 016's lead-time admin surface reads/writes that column (the same
column 002's `OrgRowDefaultsAdapter` feeds into the schedule), so there is **one source of
truth** and no drift. No `ReminderLeadTimeConfig` table is added at MVP. The vertical-default
seed is the env `REMINDER_OFFSETS_MIN` (002's `RemindersService.defaultOffsets()`) plus a
documented per-vertical recommendation table (in `builtin-templates.ts`, presentation only).

> V2 extension point (documented, not built): if template-level or per-meeting lead-time
> overrides ever need their own persisted rows beyond the existing `Meeting`/template config,
> a `ReminderLeadTimeConfig(organizationId, scopeType, scopeId, offsetsMinutes[])` table slots
> in additively without touching the org column.

---

## 5. Consumed seams (NOT modeled here — ports, no new tables)

- **RecipientLocalePort** — resolves recipient locale; safe default → org/English (no schema).
- **CommunicationPreferencePort** — honors 012 preferences; safe default allow (no schema; 012
  owns the preference table later).
- **NotificationBrandingPort** — 017 shell; safe default plain (no schema).
- **Retention enforcement** — honored via the existing retention port pattern + the new
  `NOTIFICATION_LOG` class in 014's `RetentionService.classConfig()` (no new table; the
  `LegalHold` model already covers the SESSION/FILE scopes — notification-log holds are honored
  through the same no-premature-deletion safe default at MVP).

---

## 6. Audit catalog additions (`packages/shared/src/audit.ts`)

`NOTIFICATION_ACTIONS` (registered in the API recorder's `KNOWN_ACTIONS` allowlist + added to
the `AuditEventInput.action` union — additive, the per-feature precedent):

```
notification.sent
notification.suppressed
notification.invalidated
notification.bounced
notification.template_updated
notification.lead_time_updated
```

Audit bodies carry ids/kind/reason/before-after only — **never** the recipient address or the
rendered body (the file/recording-events PII-minimization precedent). The per-send ordinary
reminder is delivery-log evidence, NOT an audit event (history-vs-audit convention); the
`reminder.fired` transition stays 002's sweeper (exactly-once, adapter-independent).

---

## 7. RBAC additions (`packages/shared/src/rbac.ts`)

Two permissions (additive, the retention precedent):

```
notification:read    // template GET + lead-time GET + delivery-log GET — Owner/Admin/Auditor; non-mutating
notification:manage  // template author/edit + lead-time PUT — Owner/Admin only; MUTATING + PRIVILEGED (MFA-gated)
```

- `notification:read` → OWNER, ADMIN, AUDITOR (read-only).
- `notification:manage` → OWNER, ADMIN only; added to `MUTATING_PERMISSIONS` **and**
  `PRIVILEGED_PERMISSIONS` (MFA-gated), matching `retention:manage`/`consent:manage`.
- AUDITOR holds `notification:read` ONLY (never manage) — Article VI read-only invariant
  (SC-008): an auditor can view the log but cannot author/trigger/resend.

---

## 8. Tenant scoping summary (Article VII / SC-011)

| Surface | Scoping mechanism |
|---|---|
| Template CRUD | `organizationId` column + `TenantPrismaService` (org-scoped client), `@OrgScoped()` guard |
| Lead-time config | `OrgMeetingDefaults.organizationId` (1:1 per org) + `@OrgScoped()` |
| Delivery-log read | `organizationId` column + `TenantPrismaService` |
| Provider webhook | PUBLIC, but the match is `providerMessageId` → row → its `organizationId`; a cross-tenant or unknown id creates/changes nothing |
| Delivery adapters | every `NotificationLog` insert stamps `organizationId` from the intent |

No query crosses an organization boundary; the webhook is the only public surface and it can
only *reconcile an existing same-org row*, never create or cross tenants.
