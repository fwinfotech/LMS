# Phase 1 — Data Model: Multichannel notifications (025)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing model is structurally altered** except `Organization` (additive back-relations only) and the pre-existing `NotificationChannel` enum / `NotificationLog` model, which the feature **extends in place** (a new enum value + the already-present `channel` column carried into the dedupe key). One versioned migration (`025_multichannel_notifications`). Both NEW models are **mutable config/contact tables** — there is **no append-only trigger** for them (verified: `prisma/migrations-extra/append_only.sql` references neither `RecipientContact` nor `OrgChannelPolicy`).

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. Admin (human) writes go through the request-scoped `TenantPrismaService` ([`contact-opt-in.service.ts`](../../apps/api/src/notifications/contact-opt-in.service.ts), [`channel-policy-admin.service.ts`](../../apps/api/src/notifications/channel-policy-admin.service.ts)); the singleton, sweeper-driven delivery graph reads via the **root `@Inject(PRISMA)` client with an explicit `organizationId` filter** ([`channel-policy.service.ts`](../../apps/api/src/notifications/channel-policy.service.ts), [`recipient-contact.resolver.ts`](../../apps/api/src/notifications/recipient-contact.resolver.ts)) — the request-scope trap avoidance (a request-scoped service cannot be injected into a singleton).

**PII-minimization rule (Article I / FR-004):** the raw E.164 numbers (`phoneE164`, `whatsappE164`) are **route-only PII** — written solely to hand to `MESSAGING_PORT` at send time, **never** copied into a log row, an audit payload, or a response in clear. The PII-minimized handle is `contactRef = sha256(e164).slice(0, 32)` ([`recipient-contact.identity.ts`](../../apps/api/src/notifications/recipient-contact.identity.ts) → `contactRefOf`); admin responses carry a `maskE164` form (`+91••••01`), never the raw number.

---

## 1. Enums (extended)

### `NotificationChannel` — SMS + WhatsApp become first-class (FR-001)

```prisma
enum NotificationChannel {
  EMAIL
  SMS       // Feature 025 — first-class (no-live-send dev/stub; India DLT compliance is a follow-up before any LIVE send)
  PUSH      // V2 — designed-for
  WHATSAPP  // Feature 025 — first-class (no-live-send dev/stub; WhatsApp Business template registration is a follow-up)
}
```

- `EMAIL` and `PUSH` pre-existed (016). Feature 025 **promotes** `SMS` + adds `WHATSAPP` as additive enum values (forward-compatible — existing `EMAIL` rows are untouched).
- The DTO mirror is `NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'WHATSAPP']` in [`dto/notification-log.dto.ts`](../../apps/api/src/notifications/dto/notification-log.dto.ts) (the channel-policy DTO + admin validator branch off this const). The messaging port narrows to the deliverable subset `type MessagingChannel = 'SMS' | 'WHATSAPP'` ([`messaging.port.ts`](../../apps/api/src/messaging/messaging.port.ts)).

> `NotificationKind` and `NotificationDeliveryStatus` are **unchanged** by 025 — SMS/WhatsApp render from the same kind/state/locale templates (FR-009) and reuse the same status lifecycle (RENDERED is the no-live-send terminal-success; SUPPRESSED records a recorded skip).

---

## 2. `NotificationLog` — the exactly-once delivery ledger, now channel-scoped (extends 016; FR-001/FR-002)

Feature 025 does **not** add columns. The `channel` column already existed (`@default(EMAIL)`); 025 makes it **load-bearing** by writing the real channel for every leg (the previously hardcoded `'EMAIL'` is replaced) and by folding `channel` into the unique `dedupeKey`.

```prisma
model NotificationLog {
  id             String              @id @default(uuid())
  organizationId String              // tenant boundary (FR-017/SC-011)
  kind           NotificationKind
  channel        NotificationChannel @default(EMAIL)  // 025: written per-leg (EMAIL|SMS|WHATSAPP)
  state          String              @default("DEFAULT")
  locale         String

  dedupeKey String @unique           // THE idempotency guard — 025: now channel-distinct

  sourceRef String
  recipientRef         String        // sha256-truncated email (EMAIL) OR contactRef (SMS/WHATSAPP)
  recipientDisplayName String?
  recipientAccountId   String?
  recipientGuestId     String?

  status          NotificationDeliveryStatus @default(RENDERED)
  renderedSubject String?            // 025: null for SMS/WHATSAPP (body-only)
  renderedBody    String?
  providerMessageId String?
  lastWebhookAt     DateTime?
  reason String?                     // 025: 'no_opted_in_contact' on a suppressed messaging leg
  correlationId String
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, kind, createdAt])
  @@index([organizationId, status])
  @@index([providerMessageId])
}
```

- **Exactly-once PER CHANNEL (FR-002):** `dedupeKey` stays globally `@unique`, but its shape is now `{org}:{channel}:{kind}:{sourceRef}:{recipientRef}[:{offset}]` ([`notification-dedupe.ts`](../../apps/api/src/notifications/notification-dedupe.ts) → `buildDedupeKey`). The EMAIL leg and the SMS leg of one logical notification therefore carry **distinct** keys: a re-fired tick dedupes each leg against its own row (Prisma `P2002` → `DEDUPED` no-op), and EMAIL never collides with SMS. This is the load-bearing change of the feature.
- **SMS/WHATSAPP body-only (FR-009):** `renderedSubject` is written `null` for messaging channels (`channel === 'EMAIL' ? rendered.subject : null` in [`notification-delivery.service.ts`](../../apps/api/src/notifications/notification-delivery.service.ts)); `renderedBody` carries the same kind/state/locale-rendered body as email.
- **No-silent-drop (FR-005):** a messaging channel with **no opted-in contact** still writes a row — `status = SUPPRESSED`, `reason = 'no_opted_in_contact'` — keyed by a stable channel-scoped `recipientRef` so the suppressed row is itself idempotent.
- **PII minimization (FR-004):** `recipientRef` is `recipientRefOf(email)` for EMAIL or the resolver's `contactRef` for SMS/WHATSAPP — never a phone number; `renderedSubject`/`renderedBody` are never copied into audit payloads.

---

## 3. `RecipientContact` — per-subject mobile contact + per-channel opt-in (NEW; FR-004; US1/US2/US3)

```prisma
model RecipientContact {
  id             String @id @default(uuid())
  organizationId String                       // tenant boundary (Article VII)

  accountId       String?                      // the subject — exactly one of account / guest
  guestIdentityId String?

  resolvedIdentityKey String                   // `account:<id>` | `guest:<id>` (the @@unique partner)

  phoneE164    String?                          // route-only PII (SMS destination) — nulled on erasure
  whatsappE164 String?                          // route-only PII (WhatsApp destination) — nulled on erasure

  optInSms      Boolean @default(false)         // consent OFF by default (DPDP Article I)
  optInWhatsapp Boolean @default(false)

  capturedByAccountId String                    // the org admin who captured/updated (attribution)
  erasedAt            DateTime?                 // feature-020 erasure hook (+ numbers nulled)

  correlationId String
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, resolvedIdentityKey])  // one contact per subject per org (idempotent upsert)
  @@index([organizationId])                         // admin list
}
```

- **Role:** holds the mobile destination + the consent flags for one meeting participant (an account member or a guest identity) so reminders/notices can reach participants who today are display-name-only.
- **Tenant-scoping field:** `organizationId`.
- **Subject XOR invariant:** exactly one of `accountId` / `guestIdentityId` must be set; the stable `resolvedIdentityKey` (`account:<id>` | `guest:<id>`) is computed deterministically by `resolvedIdentityKey()` and is the unique partner — both the service and the resolver throw if neither/both are set.
- **Idempotency invariant:** `@@unique([organizationId, resolvedIdentityKey])` — an admin re-capture **upserts one row** (no duplicate per subject); a re-capture also clears `erasedAt` (consent is being re-established with a number).
- **Consent invariants (DPDP, Article I):** `optInSms` / `optInWhatsapp` default `false`; an opt-in is only meaningful with the channel's number (`optInSms` without a `phoneE164` → `422 RECIPIENT_CONTACT_INVALID`, nothing saved); opt-out clears **both** per-channel flags (subsequent messaging legs are recorded SUPPRESSED, never silently dropped).
- **Erasure hook (Article I):** `erasedAt` + nullable numbers are in place for feature 020; the resolver guards `erasedAt !== null → null`. The actual wiring into 020's erasure registry is a **recorded follow-up** (F006) — the closed `ErasureDomain` enum needs a new value + migration, so it was recorded rather than half-wired.
- **PII boundary:** `phoneE164` / `whatsappE164` are written only to route a send; the `toDto` mapper returns `maskE164(...)` (never the raw number) and the audit constructor hashes the number to `contactRef`.

---

## 4. `OrgChannelPolicy` — the per-org, server-authoritative channel selector (NEW; FR-005; US1/US4)

```prisma
model OrgChannelPolicy {
  id             String @id @default(uuid())
  organizationId String @unique                 // tenant boundary + 1:1 (Article VII)

  channelsByKind Json @default("{}")            // { "<NotificationKind>": ["EMAIL","SMS","WHATSAPP"] }

  createdByAccountId String
  correlationId      String
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
}
```

- **Role:** a single (1:1) per-org record mapping a `NotificationKind` → the ordered channels to fan that kind across. `channelsByKind` is a validated JSON map, e.g. `{ "MEETING_REMINDER": ["EMAIL", "SMS"] }`.
- **Tenant-scoping field:** `organizationId @unique` (also enforces the 1:1).
- **Safe-default invariant (FR-005):** an **absent policy OR an absent kind ⇒ EMAIL-only** ([`channel-policy.service.ts`](../../apps/api/src/notifications/channel-policy.service.ts) → `selectChannels` always seeds `['EMAIL']` first). A missing policy therefore never silently drops a notification and never enables SMS/WhatsApp without explicit per-kind config.
- **EMAIL is implicit:** the selector de-duplicates while keeping EMAIL first, so a kind configured as `["SMS"]` still fires EMAIL **and** SMS — EMAIL is the always-present baseline.
- **Server-authoritative + channel-master gate:** channel selection is computed server-side; SMS/WHATSAPP fire only when the policy lists them **and** an opted-in contact exists (else recorded SUPPRESSED).
- **Validation invariant:** the admin PUT validates every kind key against `NOTIFICATION_KINDS` and every channel value against `NOTIFICATION_CHANNELS` (`422 RECIPIENT_CONTACT_INVALID` on an unknown kind/channel) and stores a cleaned, de-duplicated map ([`channel-policy-admin.service.ts`](../../apps/api/src/notifications/channel-policy-admin.service.ts) → `validate`).
- **Audit note (recorded decision, F007):** a channel-policy config write is **NOT audited** in this slice — only the trust-relevant *consent* state changes (contact opt-in/out) are audited. A `notification.channel_policy_updated` action slots in additively later.

---

## 5. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  recipientContacts RecipientContact[]
  orgChannelPolicy  OrgChannelPolicy?   // 1:1 per-org notification-kind → channels policy
}
```

No other existing model is touched.

---

## 6. No new persisted model in the messaging module

The `apps/api/src/messaging` module is **stateless / leaf** — it owns **no Prisma model**. `MessagingPort` ([`messaging.port.ts`](../../apps/api/src/messaging/messaging.port.ts)) delivers an already-rendered body; the `DevOutboxAdapter` captures `{ channel, to, body, locale, sentAt }` in an **in-memory** array (no DB, no live send), and the `ProviderStubAdapter` transmits nothing. The persisted delivery evidence is the `NotificationLog` row written by the notifications module — there is no parallel messaging store.

---

## 7. Migration & constraints

- One additive migration `025_multichannel_notifications`: the `WHATSAPP` enum value + the `RecipientContact` and `OrgChannelPolicy` tables (with their `@@unique` / `@@index`) + the `Organization` back-relations.
- **No append-only trigger** for the new tables — both are mutable config/contact tables (idempotent upsert is the write pattern); confirmed absent from `prisma/migrations-extra/append_only.sql`.
- `MESSAGING_TRANSPORT` (`dev` | `twilio` | `gupshup`, default `dev`) is added to [`config/env.ts`](../../apps/api/src/config/env.ts) → `ApiEnv.messagingTransport`, mirroring `EMAIL_TRANSPORT`. `dev` binds the no-live-send `DevOutboxAdapter`; `twilio`/`gupshup` bind the no-live-send `ProviderStubAdapter`.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 025_multichannel_notifications`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
