# Phase 0 Research: Multichannel notifications (025)

The key design decisions actually taken in the shipped slice, each with the rationale and the alternative rejected. Drawn from [plan.md](./plan.md), [tasks.md](./tasks.md), and the merged code under `apps/api/src/messaging` + `apps/api/src/notifications`. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so they are not rediscovered):

- **Port + mock adapter for every external transport** — the 008/015/016 precedent (a `*_PORT` symbol with a default no-live adapter, swapped behind an unchanged interface). Email already had `EmailPort` + a dev mailbox; messaging mirrors it.
- **Exactly-once via a unique dedupe key on `NotificationLog`** (016) — a re-fired sweeper tick / restart / duplicate event never double-sends because the key is `@unique` and a `P2002` is a caught no-op.
- **Audit emission via a typed `*-events.ts` constructor + a `*_ACTIONS` registry** in `@repo/shared/src/audit.ts`, written **in the same transaction** as the state change; `AuditRecorder.KNOWN_ACTIONS` spreads the registry so a new action auto-registers.
- **Request-scope discipline:** sweeper-driven singletons inject the **root `PRISMA`** with an explicit `organizationId` filter; human admin surfaces inject the request-scoped `TenantPrismaService`.
- **Default-deny RBAC:** `@OrgScoped()` + `@RequirePermission(...)` against `ROLE_PERMISSIONS`; mutating + privileged permissions are MFA-gated.

---

## R1 — Reuse the notifications module; add a SEPARATE leaf messaging module (not a new bounded context)

**Decision.** Do **not** build a parallel notifications stack for SMS/WhatsApp. **Extend** `apps/api/src/notifications` (the 016 delivery owner) for fan-out, opt-in, channel policy, and the channel-scoped dedupe key; introduce **one** new leaf module `apps/api/src/messaging` that owns only the transport ([`messaging.module.ts`](../../apps/api/src/messaging/messaging.module.ts)). The messaging module is the EmailModule analogue: `MessagingPort` + `MESSAGING_PORT` token, a `DevOutboxAdapter` (in-memory capture), a `ProviderStubAdapter` (env-wired warn stub), a dev-only `DevOutboxController`, bound by `MESSAGING_TRANSPORT`.

**Rationale.** The delivery heart, the render service, the comm-preference gate, the recipient resolution, and the exactly-once ledger already exist in notifications; SMS/WhatsApp are *additional legs of the same delivery*, not a new domain. A dedicated transport module keeps the SMS/WhatsApp send mechanics symmetric with email and isolated for the later live-provider swap.

**Alternative rejected.** A standalone "SMS service" / separate delivery pipeline — rejected: it would duplicate dedupe, rendering, suppression, and audit, and split the "what was sent" delivery log across two stores (the spec requires one channel-aware log).

---

## R2 — `MessagingPort` + two no-live-send mock adapters (parity with `EmailPort`)

**Decision.** `MessagingPort.sendRendered(channel, to, rendered)` takes an **already-rendered, body-only** message (no subject — SMS/WhatsApp are body-only, FR-009) and is fire-and-forget. Two adapters, **both no-live-send**:
- `DevOutboxAdapter` ([`dev-outbox.adapter.ts`](../../apps/api/src/messaging/dev-outbox.adapter.ts)) — pushes `{ channel, to, body, locale, sentAt }` into an in-memory array tests + the dev inspector can read; logs **`{ channel, locale }` metadata only** (never the destination number or the body).
- `ProviderStubAdapter` ([`provider-stub.adapter.ts`](../../apps/api/src/messaging/provider-stub.adapter.ts)) — wired by `MESSAGING_TRANSPORT=twilio|gupshup`, logs `{ channel }` and resolves; **transmits nothing**.

The module's `useFactory` binds `MESSAGING_PORT` to the dev outbox when `messagingTransport === 'dev'` (default) else the stub.

**Rationale.** Standing-decision parity with email: **no live sends in this feature.** A live Twilio/Gupshup transport (+ India DLT / WhatsApp Business template registration) attaches at the stub seam with **no interface change** (recorded follow-ups F001/F002). The dev outbox is the testable evidence surface ("what would have been sent").

**Alternative rejected.** Wiring a live provider behind a feature flag now — rejected: live sends require DLT / template registration + sender-ID compliance that are explicitly out of scope; a no-live-send stub keeps the slice shippable and the gate green.

---

## R3 — `@Global` leaf messaging module + the acyclic import graph (cycle break)

**Decision.** `MessagingModule` is `@Global()` and a **leaf**: it imports nothing from notifications and depends only on `API_ENV` + `Logger` (PRISMA-free). NotificationsModule imports it ([`notifications.module.ts`](../../apps/api/src/notifications/notifications.module.ts)) "for clarity" (it is global anyway), giving a **one-directional** edge `notifications → messaging`. A thin notifications-owned `MessagingNotificationAdapter` ([`messaging-notification.adapter.ts`](../../apps/api/src/notifications/messaging-notification.adapter.ts)) wraps `MESSAGING_PORT` so the delivery service routes non-EMAIL channels through one place.

**Rationale.** Keeping messaging a leaf guarantees the import graph stays acyclic (the EmailModule precedent). The wrapper adapter mirrors the existing `email-notification.adapter` indirection so the delivery service has a uniform "route this channel" surface and the messaging module never gains an edge back to notifications.

**Alternative rejected.** Injecting `MESSAGING_PORT` directly into the delivery service without the wrapper — workable, but the wrapper keeps parity with the email indirection and centralizes the `handles(channel)` test (SMS/WHATSAPP) in one spot.

---

## R4 — Channel into the dedupe key (the load-bearing exactly-once-per-channel mechanism)

**Decision.** `buildDedupeKey` ([`notification-dedupe.ts`](../../apps/api/src/notifications/notification-dedupe.ts)) now includes `channel`: `{org}:{channel}:{kind}:{sourceRef}:{recipientRef}[:{offset}]`. The key remains stored `@unique` on `NotificationLog`. The delivery service builds a key per (recipient, channel) leg; on a `P2002` it returns `DEDUPED` (the existing row is the idempotency record).

**Rationale.** Without `channel` in the key, the EMAIL leg and the SMS leg of one logical notification would collide and the second leg would be wrongly DEDUPED. Folding `channel` in makes the exactly-once guarantee **per (channel, logical-notification)**: a duplicate SMS dedupes against its own SMS row, but never against the EMAIL row. The change is forward-compatible — existing EMAIL rows keep their old keys; new sends use channel-prefixed keys; uniqueness holds. Proven by [`multichannel-exactly-once.spec.ts`](../../apps/api/test/multichannel-exactly-once.spec.ts) and the unit cases in [`notifications-dedupe.spec.ts`](../../apps/api/test/notifications-dedupe.spec.ts).

**Alternative rejected.** A separate dedupe table per channel, or composite `(channel, ...)` columns — rejected: the single unique string key already in `NotificationLog` is the proven primitive; adding `channel` to the string is the minimal, forward-compatible change with no schema columns added.

---

## R5 — Server-authoritative channel selection with an EMAIL-only safe default

**Decision.** `ChannelPolicyService.selectChannels({ org, kind })` ([`channel-policy.service.ts`](../../apps/api/src/notifications/channel-policy.service.ts)) reads `OrgChannelPolicy.channelsByKind` and returns an ordered, de-duplicated `NotificationChannel[]` that **always begins with `EMAIL`**. An absent policy or an absent kind ⇒ `['EMAIL']`. The delivery service then resolves each non-EMAIL leg's opted-in contact; with no contact the leg is recorded `SUPPRESSED 'no_opted_in_contact'` (NO-SILENT-DROP).

**Rationale.** Channel selection must be server-decided (Article X) and **fail safe**: a missing or partial policy must never drop a notification and must never enable SMS/WhatsApp without explicit per-kind config. EMAIL-as-baseline preserves the existing 016 delivery path unchanged; the policy only *adds* channels on top.

**Alternative rejected.** Letting the policy fully override (so a kind could be SMS-only) — rejected: a misconfigured policy could silently drop the reliable email leg; EMAIL stays implicit and always fires.

---

## R6 — Default-OFF, withdrawable opt-in as the consent gate (DPDP, Article I)

**Decision.** A per-subject `RecipientContact` carries `optInSms` / `optInWhatsapp` defaulting **OFF**. `RecipientContactResolver.resolve` ([`recipient-contact.resolver.ts`](../../apps/api/src/notifications/recipient-contact.resolver.ts)) returns a `{ phoneE164, contactRef }` **only** when the contact exists, is not erased, has the channel's number, **and** carries that channel's opt-in flag = true — else `null` and the caller suppresses-with-reason. Opt-out clears both flags and writes `notification.contact_opted_out`. SMS and WhatsApp opt-ins are **independent** (an SMS opt-in alone never enables WhatsApp).

**Rationale.** DPDP requires consent that is explicit (default-off), purpose-bound, and withdrawable. The resolver makes consent the hard gate on the delivery path; opt-out is honored immediately on the next send (recorded SUPPRESSED, never silently dropped). Independent per-channel flags reflect that consent to one channel is not consent to another. Proven by [`us1-multichannel-delivery.spec.ts`](../../apps/api/test/us1-multichannel-delivery.spec.ts) and [`contact-opt-in.spec.ts`](../../apps/api/test/contact-opt-in.spec.ts).

**Alternative rejected.** A single "mobile opt-in" flag covering both channels — rejected: it would treat WhatsApp consent as implied by SMS consent (the spec's US2 explicitly forbids this).

---

## R7 — PII minimization at the boundaries: route-only phone, `contactRef` everywhere else

**Decision.** The raw E.164 is stored on `RecipientContact` (route-only) and handed to `MESSAGING_PORT`, but **never** appears elsewhere in clear:
- The `NotificationLog.recipientRef` for a messaging leg is the resolver's `contactRef = sha256(e164).slice(0,32)` ([`recipient-contact.identity.ts`](../../apps/api/src/notifications/recipient-contact.identity.ts)).
- Audit payloads carry the channel(s) + `contactRef` ONLY — never the number ([`notification-events.ts`](../../apps/api/src/notifications/notification-events.ts) → `contactOptedIn` / `contactOptedOut`).
- Admin DTOs return `maskE164(...)` (`+91••••01`), never the raw number ([`contact-opt-in.service.ts`](../../apps/api/src/notifications/contact-opt-in.service.ts) → `toDto`).
- Both mock adapters log `{ channel[, locale] }` metadata only.

This is **not** encryption-at-rest — the number must be reproducible to route the send, so it is stored in clear in a route-only column (the masking/hashing happens at every *boundary*, mirroring the recording/file PII-min precedent rather than the signing-secret encryption precedent).

**Rationale.** FR-004 / Article I: minimize PII exposure at log, audit, admin, and operational-log boundaries while still being able to route a send. A one-way hash of the number cannot route a send, so the number itself stays route-only and every projection of it is masked/hashed.

**Alternative rejected.** Encrypting the number at rest (the signing-secret pattern) — rejected: it adds key management for no boundary-exposure benefit; the number is already never emitted in clear, and erasure nulls it (the 020 hook).

---

## R8 — Idempotent admin opt-in upsert + in-transaction audit (no unaudited consent change)

**Decision.** `ContactOptInService.upsert` ([`contact-opt-in.service.ts`](../../apps/api/src/notifications/contact-opt-in.service.ts)) is idempotent on `@@unique([organizationId, resolvedIdentityKey])` — a re-capture updates one row in place (and clears `erasedAt`). The write **and** the `notification.contact_opted_in` audit happen in the **same `$transaction`**; opt-out likewise writes `notification.contact_opted_out` in-tx. The tenant write goes through `TenantPrismaService`; the in-tx audit write uses the root transaction client (the audit table is not tenant-owned).

**Rationale.** Article XIV: a trust-relevant consent state change must never be unaudited — the in-tx emit guarantees that a crash between the write and the audit cannot leave an unaudited row. Idempotent upsert keeps one contact per subject (the spec's "re-capture upserts" requirement).

**Alternative rejected.** Best-effort post-commit audit — rejected: a crash window could leave an unaudited consent change (the same reason 019 rejected it).

---

## R9 — Reuse the 016 RBAC permissions; no new permission, MFA-gated mutations

**Decision.** The opt-in + channel-policy admin surfaces reuse `notification:read` (GET) and `notification:manage` (PUT/DELETE) — **no new RBAC permission** ([`contact-opt-in.controller.ts`](../../apps/api/src/notifications/contact-opt-in.controller.ts), [`channel-policy.controller.ts`](../../apps/api/src/notifications/channel-policy.controller.ts)). `notification:read` is held by Owner/Admin/Auditor; `notification:manage` by Owner/Admin only and is mutating + privileged (MFA-gated). `@OrgScoped()` makes another org indistinguishable from nonexistent (404).

**Rationale.** Article VI / single authorization model: a contact/policy write is a notification-config write, the exact authority `notification:manage` already grants. Auditor stays read-only automatically (it holds `notification:read`, never `notification:manage`). Proven by [`notifications-authorization-matrix.spec.ts`](../../apps/api/test/notifications-authorization-matrix.spec.ts).

**Alternative rejected.** A new `contact:manage` permission — rejected: it fragments the matrix for no new trust boundary; the existing notification-manage authority is exactly the right scope.

---

## R10 — `MESSAGING_TRANSPORT` env switch (mirror `EMAIL_TRANSPORT`); dev-only outbox inspector

**Decision.** `MESSAGING_TRANSPORT: z.enum(['dev','twilio','gupshup']).default('dev')` in [`config/env.ts`](../../apps/api/src/config/env.ts) → `ApiEnv.messagingTransport`. The `/dev/outbox` inspector ([`dev-outbox.controller.ts`](../../apps/api/src/messaging/dev-outbox.controller.ts)) is `@ApiExcludeController()` (not API surface) and registered by the module **only when `NODE_ENV=development`** — never mounted in production.

**Rationale.** Symmetry with the email transport switch; a single env decides the bound adapter. The inspector is dev tooling for "what would have been sent" and must never leak into the contract or production.

**Alternative rejected.** Always mounting the outbox inspector — rejected: it would expose captured message metadata as a real endpoint; gating it to development keeps it tooling-only.
