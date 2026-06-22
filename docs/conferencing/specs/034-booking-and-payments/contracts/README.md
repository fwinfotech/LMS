# Contracts — Public Booking + Client Payment Collection (034)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). Frontends consume **`@repo/api-client` only** (Article XIX). This README is the human-readable per-feature excerpt of that single machine-readable contract.

The feature ships TWO disjoint surfaces on ONE module:

| File | Surface |
| --- | --- |
| [public-booking.md](./public-booking.md) | `@Public` client booking: resolve a page, reserve a slot (exactly-once), join the waitlist, the inbound collection webhook |
| [admin-booking.md](./admin-booking.md) | `@OrgScoped` control plane: create/publish/unpublish pages, open/close slots, list bookings/waitlist, no-show / cancel fee verdicts |

Source controllers:
- `apps/api/src/booking/booking-public.controller.ts` — `@Controller('booking')`
- `apps/api/src/booking/booking-admin.controller.ts` — `@Controller('orgs/:orgId/booking')`
- DTOs: `apps/api/src/booking/dto/booking.dto.ts`

## Conventions

- **`@Public` booking surface (`/booking/…`):** no auth. The org is resolved server-side from the path `:slug` → `BookablePage.organizationId`, NEVER from a client-supplied org id (FR-003/FR-005). The service uses raw `@Inject(PRISMA)`, never `TenantPrismaService`. A forged/unpublished slug → `404 BOOKING_PAGE_NOT_FOUND` (indistinguishable from a real-but-unpublished page; no existence leak).
- **Inbound collection webhook (`/booking/webhooks/:processor`, `@Public`):** verified by a SEPARATE HMAC secret (`BOOKING_PAYMENT_WEBHOOK_SECRET`) over the EXACT raw body BEFORE any logic (Article XVII); Zod-validated (`.strict()` rejects extra fields); mapped to the `BookingPayment` by `processorOrderRef` (never a client-supplied org id, never the SaaS `subscriptionRef`); exactly-once via the unique `(processor, eventId)` ledger + the unique `processorPaymentRef`. DISJOINT from the SaaS `/billing/webhooks` route (FR-007).
- **Admin control plane (`/orgs/{orgId}/booking/…`):** `@OrgScoped()` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → `404 NOT_FOUND` (Article VII). `@RequirePermission('booking:read' | 'booking:manage')` (default-deny — a non-permitted caller is `403`). Tenant-owned reads/writes go through the request-scoped `TenantPrismaService`; a HOST is additionally narrowed to its OWN pages (`practitionerAccountId === actor.accountId`) — a foreign/other-host page → `404`.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → `400 VALIDATION_FAILED`. The inbound webhook body uses Zod (`bookingWebhookEventSchema`).
- **Money (Article X):** all amounts are MINOR-unit integers (paise). Default `currency` is `INR`.
- **Idempotency (Article XII):** `reserve` is idempotent on the client `idempotencyKey` (`@@unique([bookablePageId, idempotencyKey])`); the slot reservation is exactly-once on `Booking.slotId @unique`; the webhook is exactly-once on `(processor, eventId)` + `processorPaymentRef @unique`.
- **Audit (Article XIV):** every state change emits a `booking.*` event through the 009 `AuditRecorder` in the same transaction (no unaudited path), PII-free (ids/outcome/counts only — never card data).

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `booking:read` (NEW) | Owner, Admin, Auditor + **Host own-scope** | No (absent from `MUTATING_PERMISSIONS` — the Auditor-read-only invariant) | No |
| `booking:manage` (NEW) | Owner, Admin + **Host own-scope** | Yes | **No** (NOT MFA-gated — the `attendance:manage` / `lobby:admit` precedent) |

The `@Public` booking + webhook routes carry no permission (they are `@Public`); they are authenticated by the slug→page→org resolution and the separate webhook HMAC respectively.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `BOOKING_PAGE_NOT_FOUND` | 404 | No PUBLISHED page at this slug / a foreign or other-host page (indistinguishable, no leak) |
| `BOOKING_NOT_FOUND` | 404 | No such slot/booking on this page; an unmappable webhook `orderRef`; a slot vanished during confirm |
| `SLOT_TAKEN` | 409 | The slot is no longer OPEN, or a concurrent reserve won the `Booking.slotId @unique` race; or the waitlist is busy after retries |
| `BOOKING_INVALID_STATE` | 409 | An illegal transition (close a non-OPEN slot; mark a non-CONFIRMED booking no-show; cancel an already-closed booking); a duplicate page slug per org |
| `BOOKING_WEBHOOK_VALIDATION_FAILED` | 400 | Bad/empty webhook signature, malformed JSON, or a payload failing Zod validation (fail-closed) |
| `NOT_FOUND` | 404 | An unknown webhook processor path segment; a foreign `:orgId` on the admin plane |
| `PERMISSION_DENIED` | 403 | A caller without the required `booking:*` permission (default-deny) |
| `VALIDATION_FAILED` | 400 | A request DTO failed `class-validator` |

The machine-readable source of truth is `apps/api/openapi.json` / `packages/api-client/src/schema.ts`.
