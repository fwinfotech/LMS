# Contracts — Multichannel notifications (025)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). Frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`.

Feature 025 adds **two** owned admin surfaces (recipient contacts + channel policy). It does **not** add a public delivery endpoint — SMS/WhatsApp delivery is driven server-side by the 016 delivery service (the 002 reminder sweeper / event-at-source paths), and the "what was sent" view is the existing channel-aware [delivery log](../../../specs/016-notifications/) GET, now carrying SMS/WHATSAPP rows.

## Surfaces

| Surface | Routes | Permission |
| --- | --- | --- |
| Recipient contacts ([`contact-opt-in.controller.ts`](../../../apps/api/src/notifications/contact-opt-in.controller.ts)) | `GET / PUT / DELETE /orgs/{orgId}/notifications/contacts` | `notification:read` (GET) / `notification:manage` (PUT, DELETE) |
| Channel policy ([`channel-policy.controller.ts`](../../../apps/api/src/notifications/channel-policy.controller.ts)) | `GET / PUT /orgs/{orgId}/notifications/channel-policy` | `notification:read` (GET) / `notification:manage` (PUT) |
| Dev outbox inspector ([`dev-outbox.controller.ts`](../../../apps/api/src/messaging/dev-outbox.controller.ts)) | `GET /dev/outbox` | `@Public()`, `@ApiExcludeController()` — **dev only, NOT in the contract** |

## Conventions

- **Base path (owned admin surfaces):** org-scoped under `/orgs/{orgId}/notifications/…` with `@OrgScoped()` + `@RequirePermission('notification:read' | 'notification:manage')`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404 NOT_FOUND** (indistinguishable from nonexistent — Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **Auth:** Bearer session token (001). Missing/invalid → **401**. `notification:manage` is mutating + privileged → **MFA-gated** (no MFA → **403 `MFA_ENROLLMENT_REQUIRED`**).
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). Raw E.164 numbers are `@Matches(E164_PATTERN)`-validated at the DTO boundary (→ **400 `VALIDATION_FAILED`**); deeper semantic checks (XOR subject, opt-in-needs-number, unknown kind/channel) are enforced in the service (→ **422 `RECIPIENT_CONTACT_INVALID`**).
- **PII minimization (Article I / FR-004):** the raw phone is **route-only** — responses return `maskE164` forms (`+91••••01`), never the raw number; audit payloads carry the channel(s) + a `contactRef` hash only.
- **Audit (Article XIV):** contact opt-in/out emit `notification.contact_opted_in` / `notification.contact_opted_out` **in the same transaction** as the write (no unaudited consent change), PII-free. A channel-policy config write is **not audited** in this slice (recorded follow-up F007). SMS/WHATSAPP sends reuse `notification.sent` / `notification.suppressed` / `notification.bounced` with the channel in the payload.

## Permissions used (reused from 016 — NO new permission)

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `notification:read` | Owner, Admin, Auditor | No (Auditor read-only invariant) | No |
| `notification:manage` | Owner, Admin | Yes | Yes |

---

## `GET /orgs/{orgId}/notifications/contacts`

- **Permission:** `notification:read`.
- **Response `RecipientContactListDto`:** `{ items: RecipientContactDto[] }`, newest-updated first.
- **`RecipientContactDto`** (MASKED — never the raw number): `{ id, accountId|null, guestIdentityId|null, resolvedIdentityKey, phoneMasked|null, whatsappMasked|null, optInSms, optInWhatsapp, erasedAt|null, updatedAt }`.

## `PUT /orgs/{orgId}/notifications/contacts`

- **Permission:** `notification:manage` (MFA-gated). Idempotent upsert on `(organizationId, resolvedIdentityKey)`.
- **Request `UpsertRecipientContactDto`:**
  - `accountId?` (uuid) / `guestIdentityId?` (uuid) — exactly one.
  - `phoneE164?` (string, `@Matches` E.164) — the SMS destination.
  - `whatsappE164?` (string, `@Matches` E.164) — the WhatsApp destination.
  - `optInSms` (boolean, required) / `optInWhatsapp` (boolean, required).
- **Response:** `RecipientContactDto` (masked).
- **Errors:** `422 RECIPIENT_CONTACT_INVALID` (neither/both subjects; `optInSms` without `phoneE164`; `optInWhatsapp` without `whatsappE164`; a normalization failure); `400 VALIDATION_FAILED` (a malformed E.164 at the DTO boundary); `404 NOT_FOUND` (foreign org); `403 PERMISSION_DENIED` / `MFA_ENROLLMENT_REQUIRED`.
- **Side effect:** writes/updates the `RecipientContact` row **and** `notification.contact_opted_in` (PII-free, channel(s) + `contactRef`) in one transaction; a re-capture clears `erasedAt`.

## `DELETE /orgs/{orgId}/notifications/contacts`

- **Permission:** `notification:manage` (MFA-gated). Withdraw opt-in on **all** channels.
- **Query:** `accountId?` / `guestIdentityId?` (exactly one identifies the subject).
- **Response:** `RecipientContactDto` (masked) with `optInSms: false` / `optInWhatsapp: false`.
- **Errors:** `404 NOTIFICATION_NOT_FOUND` (no contact for the subject); `422 RECIPIENT_CONTACT_INVALID` (neither/both subjects); `404 NOT_FOUND` (foreign org); `403`.
- **Side effect:** clears both flags **and** `notification.contact_opted_out` (PII-free) in one transaction. Subsequent messaging legs for that subject are recorded `SUPPRESSED 'no_opted_in_contact'`.

## `GET /orgs/{orgId}/notifications/channel-policy`

- **Permission:** `notification:read`.
- **Response `ChannelPolicyDto`:** `{ channelsByKind: Record<string, string[]>, defaultChannels: ["EMAIL"] }`. An org with no policy returns `{ channelsByKind: {}, defaultChannels: ["EMAIL"] }`.

## `PUT /orgs/{orgId}/notifications/channel-policy`

- **Permission:** `notification:manage` (MFA-gated). Idempotent upsert of the 1:1 `OrgChannelPolicy`.
- **Request `UpdateChannelPolicyDto`:** `{ channelsByKind: Record<NotificationKind, NotificationChannel[]> }` — a free-form map (`@IsObject`); the service validates every kind key against `NotificationKind` and every channel value against `NotificationChannel`, and de-duplicates. Example: `{ "MEETING_REMINDER": ["EMAIL", "SMS"] }`.
- **Response:** `ChannelPolicyDto` (the validated map + `defaultChannels: ["EMAIL"]`).
- **Errors:** `422 RECIPIENT_CONTACT_INVALID` (unknown kind key; non-array channels; unknown channel value); `404 NOT_FOUND` (foreign org); `403`.
- **Note:** EMAIL is always implicit at selection time — a kind listed as `["SMS"]` still fires EMAIL + SMS.

## Error codes (in `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `RECIPIENT_CONTACT_INVALID` | 422 | A contact upsert with no/both subjects, a bad E.164, an opt-in without the channel's number, or a channel-policy with an unknown kind/channel; nothing saved |
| `NOTIFICATION_NOT_FOUND` | 404 | Opt-out for an unknown subject (also covers another org's — indistinguishable, tenant isolation) |

Existing reused: `VALIDATION_FAILED` (400), `PERMISSION_DENIED` (403), `MFA_ENROLLMENT_REQUIRED` (403), `INVALID_TOKEN` (401), `NOT_FOUND` (404).

## Delivery-record shape (not a new endpoint)

SMS/WHATSAPP legs surface as `NotificationLog` rows in the existing channel-aware delivery log ([`NotificationLogItemDto`](../../../apps/api/src/notifications/dto/notification-log.dto.ts)): `{ id, kind, channel: 'EMAIL'|'SMS'|'WHATSAPP'|'PUSH', state, locale, status, dedupeKey, sourceRef, recipientRef, recipientDisplayName, reason, correlationId, createdAt }`. The `recipientRef` is PII-minimized (never the phone); `reason='no_opted_in_contact'` on a suppressed messaging leg.
