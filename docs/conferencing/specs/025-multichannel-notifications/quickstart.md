# Quickstart: Multichannel notifications (025)

How to exercise feature 025 locally. All transport is **mock/no-live**: SMS/WhatsApp go through `MESSAGING_PORT` bound to the in-memory `DevOutboxAdapter` (nothing is transmitted), email through the existing dev mailbox. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres 17). Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 025_multichannel_notifications
```
Adds the `WHATSAPP` value to `NotificationChannel`, the `RecipientContact` + `OrgChannelPolicy` tables, and the `Organization` back-relations. **No append-only trigger** (both tables are mutable config/contact tables). `NotificationLog` gains no columns — its existing `channel` column is now written per-leg and folded into the unique `dedupeKey`.

## 2. Configure env (mock/no-live defaults)

```
MESSAGING_TRANSPORT=dev    # dev → in-memory DevOutboxAdapter (no live send); twilio|gupshup → no-live-send ProviderStubAdapter
```
`dev` is the default. The `/dev/outbox` inspector is mounted only when `NODE_ENV=development`.

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The new surfaces are the contact + channel-policy controllers; frontends consume `@repo/api-client` only (Article XIX).

## 4. Capture a recipient contact + opt-in (US1 — admin plane)

Auth: an Owner/Admin holding `notification:manage` (MFA-gated). `@OrgScoped()` — another org is **404**.

`PUT /orgs/{orgId}/notifications/contacts` — body `UpsertRecipientContactDto`:
```json
{
  "accountId": "<uuid>",          // exactly one of accountId / guestIdentityId
  "phoneE164": "+919876500001",   // route-only; masked in responses
  "whatsappE164": "+919876500005",
  "optInSms": true,
  "optInWhatsapp": false
}
```
Response is `RecipientContactDto` with `phoneMasked` / `whatsappMasked` — **never the raw number**. The write + `notification.contact_opted_in` audit happen in one transaction; the audit payload carries the channel(s) + a `contactRef` hash only.

Guard cases:
- `optInSms: true` with no `phoneE164` → **422 `RECIPIENT_CONTACT_INVALID`** ("optInSms requires a phoneE164"), nothing saved.
- A non-E.164 number (e.g. `"98765"`) → **400** at the DTO `@Matches(E164_PATTERN)` boundary.
- Neither / both subjects set → **422 `RECIPIENT_CONTACT_INVALID`**.

## 5. Set the channel policy (US1 — server-authoritative selection)

`PUT /orgs/{orgId}/notifications/channel-policy` — body `UpdateChannelPolicyDto`:
```json
{ "channelsByKind": { "MEETING_REMINDER": ["EMAIL", "SMS"] } }
```
Auth: `notification:manage` (MFA-gated). The service validates every kind key against `NotificationKind` and every channel against `NotificationChannel` (else **422 `RECIPIENT_CONTACT_INVALID`**), then upserts the 1:1 `OrgChannelPolicy`. EMAIL is implicit — a kind listed as `["SMS"]` still fires EMAIL **and** SMS.

`GET /orgs/{orgId}/notifications/channel-policy` (`notification:read`) → `ChannelPolicyDto` `{ channelsByKind, defaultChannels: ["EMAIL"] }`. An org with no policy returns `{ channelsByKind: {}, defaultChannels: ["EMAIL"] }` (the EMAIL-only safe default).

## 6. Fire a multichannel delivery (US1 — the fan-out)

Delivery is driven by the singleton `NotificationDeliveryService.deliver(...)` (in tests via the [`messaging-helpers.ts`](../../apps/api/test/messaging-helpers.ts) `deliverDirect` wrapper; in production by the 002 reminder sweeper). For an opted-in contact + a policy listing SMS for `MEETING_REMINDER`:

- An **EMAIL** `NotificationLog` row (`status=RENDERED`) **and** an **SMS** row (`status=RENDERED`) are written, with **distinct** `dedupeKey`s.
- The `DevOutboxAdapter` captures the SMS body: `{ channel: "SMS", to: "+919876500001", body, locale, sentAt }` (no-live-send) — readable via the helper `outboxOn(h, 'SMS')` or `GET /dev/outbox` in development.

Key negative / guard cases:
- **Policy lists SMS but no opt-in** ⇒ EMAIL `RENDERED`; the SMS leg is **recorded `SUPPRESSED`, `reason='no_opted_in_contact'`** (NO-SILENT-DROP) and the outbox captures nothing.
- **No policy** ⇒ EMAIL-only (no SMS row at all — the safe default).
- **SMS opt-in alone** ⇒ a WhatsApp leg (if WhatsApp is policy-listed) is `SUPPRESSED 'no_opted_in_contact'` — an SMS opt-in never enables WhatsApp (US2).
- **Independent WhatsApp opt-in** ⇒ a `WHATSAPP` row `RENDERED` + the outbox captures the WhatsApp body.

## 7. Opt-out (US3 — withdrawable consent)

`DELETE /orgs/{orgId}/notifications/contacts?accountId=<uuid>` (or `?guestIdentityId=`) — `notification:manage`, MFA-gated. Clears **both** per-channel flags, writes `notification.contact_opted_out` (PII-free), returns the masked DTO with `optInSms: false`. A subsequent SMS leg for that subject is recorded `SUPPRESSED 'no_opted_in_contact'` — never silently dropped. An unknown subject → **404 `NOTIFICATION_NOT_FOUND`**.

## 8. Exactly-once per channel (US5)

Re-firing the same delivery (a re-fired tick / restart) produces **exactly one row per channel** — the second attempt dedupes against each channel's own row (`DEDUPED`), never against another channel's. The EMAIL row and the SMS row of one notification carry distinct keys and are independent.

## 9. View the delivery log per channel (US4)

`GET /orgs/{orgId}/notifications/logs` (the existing 016 channel-aware log, `notification:read`) lists the SMS/WHATSAPP rows alongside EMAIL; each item carries `channel`, `status`, `reason`, and a PII-minimized `recipientRef` (never the phone). The contact list masks every number.

## 10. Run the targeted suites + gates

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build
pnpm -r test
```
Feature-025 specs:
[`apps/api/test/us1-multichannel-delivery.spec.ts`](../../apps/api/test/us1-multichannel-delivery.spec.ts),
[`multichannel-exactly-once.spec.ts`](../../apps/api/test/multichannel-exactly-once.spec.ts),
[`contact-opt-in.spec.ts`](../../apps/api/test/contact-opt-in.spec.ts),
[`multichannel-tenant-isolation.spec.ts`](../../apps/api/test/multichannel-tenant-isolation.spec.ts),
[`messaging-no-live-send.spec.ts`](../../apps/api/test/messaging-no-live-send.spec.ts),
[`notifications-dedupe.spec.ts`](../../apps/api/test/notifications-dedupe.spec.ts) (channel-distinct cases),
plus the extended [`notifications-audit-completeness.spec.ts`](../../apps/api/test/notifications-audit-completeness.spec.ts) and the reused [`notifications-authorization-matrix.spec.ts`](../../apps/api/test/notifications-authorization-matrix.spec.ts).
