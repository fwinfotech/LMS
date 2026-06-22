# Requirements checklist — Multichannel notifications (025)

**Purpose**: Map every functional requirement and non-functional invariant in [spec.md](../spec.md) to its SHIPPED status and the safety-invariant test(s) that prove it. This feature is **already built + merged**; every item is DONE. Test paths are clickable; the loudly-named invariant `describe`/`it` is cited.

## Functional requirements

- [x] **FR-001** — SMS + WhatsApp are first-class `NotificationChannel` values; `NotificationLog` records the channel per delivery.
  - Shipped: `WHATSAPP` added to the `NotificationChannel` enum (schema.prisma) + `'WHATSAPP'` in `NOTIFICATION_CHANNELS` ([`dto/notification-log.dto.ts`](../../apps/api/src/notifications/dto/notification-log.dto.ts)); the delivery service writes the real `channel` per leg ([`notification-delivery.service.ts`](../../apps/api/src/notifications/notification-delivery.service.ts)).
  - Proof: [`us1-multichannel-delivery.spec.ts`](../../apps/api/test/us1-multichannel-delivery.spec.ts) — `opted-in contact + SMS policy ⇒ EMAIL + SMS rows` and `independent WhatsApp opt-in drives a delivered WHATSAPP row`.

- [x] **FR-002** — EXACTLY-ONCE per (channel, dedupeKey); `dedupeKey` stays globally unique and includes the channel.
  - Shipped: `buildDedupeKey` folds `channel` into `{org}:{channel}:{kind}:{sourceRef}:{recipientRef}[:{offset}]` ([`notification-dedupe.ts`](../../apps/api/src/notifications/notification-dedupe.ts)); `NotificationLog.dedupeKey` `@unique`; `P2002 → DEDUPED` no-op.
  - Proof: **`describe('INVARIANT: exactly-once PER CHANNEL (T023)')`** in [`multichannel-exactly-once.spec.ts`](../../apps/api/test/multichannel-exactly-once.spec.ts) — `EMAIL and SMS … are DISTINCT rows`, `a re-fired tick produces EXACTLY ONE row per channel`, `a duplicate SMS dedupes against its OWN SMS row`; unit cases in [`notifications-dedupe.spec.ts`](../../apps/api/test/notifications-dedupe.spec.ts) — `EMAIL and SMS … are DISTINCT (exactly-once per channel)`.

- [x] **FR-003** — SMS/WhatsApp delivery goes through a `MessagingPort` with a no-live-send dev outbox + an env-wired provider stub.
  - Shipped: [`messaging.port.ts`](../../apps/api/src/messaging/messaging.port.ts), [`dev-outbox.adapter.ts`](../../apps/api/src/messaging/dev-outbox.adapter.ts), [`provider-stub.adapter.ts`](../../apps/api/src/messaging/provider-stub.adapter.ts), bound by `MESSAGING_TRANSPORT` in [`messaging.module.ts`](../../apps/api/src/messaging/messaging.module.ts).
  - Proof: **`describe('INVARIANT: messaging NO-LIVE-SEND (T026)')`** in [`messaging-no-live-send.spec.ts`](../../apps/api/test/messaging-no-live-send.spec.ts) — `the dev outbox is bound as MESSAGING_PORT in dev/test`, `a delivered SMS is CAPTURED … never transmitted`, `the provider stub sends NOTHING`.

- [x] **FR-004** — Per-subject (account or guest) E.164 contact with per-channel opt-in, org-scoped, PII-minimized (`contactRef = sha256(e164)` truncated) at the boundaries; raw number stored only to route, never logged/audited in clear.
  - Shipped: `RecipientContact` model + `contactRefOf` / `maskE164` ([`recipient-contact.identity.ts`](../../apps/api/src/notifications/recipient-contact.identity.ts)); masked DTO ([`contact-opt-in.service.ts`](../../apps/api/src/notifications/contact-opt-in.service.ts) `toDto`); PII-free audit ([`notification-events.ts`](../../apps/api/src/notifications/notification-events.ts)).
  - Proof: [`contact-opt-in.spec.ts`](../../apps/api/test/contact-opt-in.spec.ts) — `capture ⇒ a contact row + notification.contact_opted_in audit (PII-free)` (asserts the response + audit JSON do **not** contain the number), `the list surface masks every number`; [`messaging-no-live-send.spec.ts`](../../apps/api/test/messaging-no-live-send.spec.ts) — `the delivery operational log carries no phone number`.

- [x] **FR-005** — Channel selection is server-authoritative: a per-org policy maps kinds → channels with EMAIL as the safe default; SMS/WhatsApp fire only when listed AND an opted-in contact exists, else recorded-as-skipped (never silent).
  - Shipped: [`channel-policy.service.ts`](../../apps/api/src/notifications/channel-policy.service.ts) (`selectChannels` seeds `['EMAIL']`); the delivery service records `SUPPRESSED 'no_opted_in_contact'` for a messaging leg with no contact.
  - Proof: [`us1-multichannel-delivery.spec.ts`](../../apps/api/test/us1-multichannel-delivery.spec.ts) — `SMS policy but NO opt-in ⇒ EMAIL delivered, SMS leg recorded SUPPRESSED (not dropped)`, `no policy ⇒ EMAIL-only safe default`.

- [x] **FR-006** — Opt-in/opt-out recorded via `notification.contact_opted_in` / `notification.contact_opted_out`; SMS/WhatsApp SENDS reuse `notification.sent/suppressed/bounced` with the channel in the payload.
  - Shipped: the two actions in `NOTIFICATION_ACTIONS` ([`packages/shared/src/audit.ts`](../../packages/shared/src/audit.ts)); typed constructors ([`notification-events.ts`](../../apps/api/src/notifications/notification-events.ts)); the in-tx audit in [`contact-opt-in.service.ts`](../../apps/api/src/notifications/contact-opt-in.service.ts).
  - Proof: [`notifications-audit-completeness.spec.ts`](../../apps/api/test/notifications-audit-completeness.spec.ts) — `feature 025: contact opt-in/out emit the two new actions; channel-stamped sends carry the channel` (asserts `notification.sent` payloads include `EMAIL` and `SMS`).

- [x] **FR-007** — Admin surfaces require `notification:manage` (Owner/Admin, MFA-gated); reads require `notification:read`. Tenant-scoped + default-deny.
  - Shipped: `@OrgScoped()` + `@RequirePermission(...)` on [`contact-opt-in.controller.ts`](../../apps/api/src/notifications/contact-opt-in.controller.ts) and [`channel-policy.controller.ts`](../../apps/api/src/notifications/channel-policy.controller.ts); reuses the 016 permissions (no new permission).
  - Proof: [`notifications-authorization-matrix.spec.ts`](../../apps/api/test/notifications-authorization-matrix.spec.ts) — `AUDITOR cannot MANAGE … 403`, `manage WITHOUT MFA → MFA_ENROLLMENT_REQUIRED`, `default-deny: HOST/PARTICIPANT cannot read or manage`.

- [x] **FR-008** — Provider delivery/bounce webhooks reconcile SMS/WhatsApp rows by `providerMessageId` via the existing webhook path, unchanged.
  - Shipped: unchanged 016 webhook path ([`notification-webhook.service.ts`](../../apps/api/src/notifications/notification-webhook.service.ts)) + the existing `@@index([providerMessageId])` on `NotificationLog`; SMS/WHATSAPP rows are reconcilable identically. (No live provider transmits in this slice — the path is unchanged and ready.)
  - Proof: structural — the webhook service + `providerMessageId` index are unchanged by 025; the channel-stamped rows carry the same `providerMessageId` column.

- [x] **FR-009** — SMS/WhatsApp bodies render from the same kind/state/locale templates (en + hi); no subject (body-only).
  - Shipped: the delivery service renders once and routes the body; `renderedSubject = channel === 'EMAIL' ? rendered.subject : null` ([`notification-delivery.service.ts`](../../apps/api/src/notifications/notification-delivery.service.ts)); `MessagingPort.sendRendered` is body-only.
  - Proof: [`us1-multichannel-delivery.spec.ts`](../../apps/api/test/us1-multichannel-delivery.spec.ts) — `captured[0].body.length` > 0 for the SMS leg; the dev outbox captures a `{ body, locale }` with no subject.

## Non-functional / invariants

- [x] **Tenant isolation (Article VII)** — every contact/policy/log row carries `organizationId`; every query scoped.
  - Proof: **`describe('INVARIANT: multichannel tenant isolation (T025)')`** in [`multichannel-tenant-isolation.spec.ts`](../../apps/api/test/multichannel-tenant-isolation.spec.ts) — `org B's owner cannot capture a contact into org A` (403/404), `org B's contact list does NOT show org A's contacts`, `org B's channel policy is independent of org A's`, `org A's SMS opt-in + policy never produces an SMS row in org B`.

- [x] **DPDP (Article I)** — opt-in default OFF; opt-out honored; phone PII-minimized at boundaries; `erasedAt` present for the 020 erasure hook.
  - Shipped: `optInSms`/`optInWhatsapp` `@default(false)`; opt-out clears both flags; `erasedAt` + nullable numbers + the resolver `erasedAt !== null → null` guard.
  - Proof: [`contact-opt-in.spec.ts`](../../apps/api/test/contact-opt-in.spec.ts) — `opt-out ⇒ notification.contact_opted_out + subsequent SMS leg SUPPRESSED (not dropped)`, `opt-in without the channel number is rejected (422, nothing saved)`. (The 020 erasure-registry wiring is recorded follow-up **F006**.)

- [x] **Server-authoritative + idempotent (Article X)** — channel fan-out reuses the 002 sweeper + the channel-scoped unique dedupe key (no new scheduler).
  - Proof: the exactly-once-per-channel suite above + the idempotent admin upsert in [`contact-opt-in.spec.ts`](../../apps/api/test/contact-opt-in.spec.ts) — `re-capture is IDEMPOTENT (one row per subject)`.

- [x] **Audit completeness (Article XIV)** — no unaudited trust-relevant state change; consent opt-in/out audited in-tx, PII-free.
  - Proof: [`notifications-audit-completeness.spec.ts`](../../apps/api/test/notifications-audit-completeness.spec.ts) (the feature-025 case) + the audit-PII-free generalized backstop (`audit-pii-free-generalized.spec.ts`). The channel-policy config write is intentionally **not** audited in this slice (recorded follow-up **F007**).

## Recorded follow-ups (tracked, not regressions)

- **F001/F002** — India DLT / WhatsApp Business template registration + a live Twilio/Gupshup transport behind `MESSAGING_TRANSPORT` (the stub stays no-live-send tonight).
- **F003** — recipient self-service opt-in (a public link / `apps/web` UI); capture is admin-only in this slice.
- **F004** — per-channel retry/backoff durability (BullMQ V2).
- **F005** — `apps/admin` + `apps/web` UI for the contact + policy surfaces (API-first this slice).
- **F006** — `RecipientContact` erasure contributor wired into feature 020's registry (`erasedAt` + nulled numbers are already in place; the closed `ErasureDomain` enum needs a new value + migration).
- **F007** — channel-policy config-write audit (`notification.channel_policy_updated`); the trust-relevant consent state changes ARE audited.
