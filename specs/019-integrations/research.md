# Phase 0 Research: Integrations (019)

Every `/speckit.clarify` focus item and every technology choice is resolved here with a decision, rationale, and the alternatives rejected. The spec's Clarifications C1–C7 are the input; these R-items are the concrete technical resolutions the plan, data-model, and contracts build on. No `NEEDS CLARIFICATION` remains.

Conventions discovered in the scaffold and reused (so we do not rediscover them):

- Inbound webhooks already exist twice — billing (`apps/api/src/billing/webhooks.{controller,service}.ts`) and notifications (`apps/api/src/notifications/notification-webhook.service.ts`). Both: `@Public()` controller, HMAC signature verified over canonical bytes BEFORE any logic, Zod-validate, map to org via a STORED ref (never client-asserted), idempotent/monotonic apply, unknown/cross-tenant ref → ignored. We mirror this for inbound and invert it for outbound.
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; the API `AuditRecorder.KNOWN_ACTIONS` allowlist must include the new registry or every emit throws "Unknown audit action". Secrets are structurally excluded and scrubbed (`FORBIDDEN_KEY` regex) before the hash is computed.
- Authorization: global `AuthGuard` (resolves `request.actor`) → global `PermissionsGuard` (`@RequirePermission` against `ROLE_PERMISSIONS`, `@OrgScoped` binds `:orgId`, privileged → MFA gate). Default-deny is the mechanism: a non-`@Public` route with no permission metadata is 403.
- Cross-feature seams are PORTS with a default adapter, rebound by importing the owning module (011 `MEETING_TEMPLATE_PORT`, 015 `PLAN_LIMITS_PORT`, 016 `NOTIFICATION_PORT`). The 002 `CalendarSyncPort` is declared-only and currently UNBOUND.
- Server-authoritative firing: `@Cron` sweepers disabled under `NODE_ENV=test` (the AppModule gates `ScheduleModule.forRoot()`); every sweeper is covered by DIRECT invocation in its spec.
- Entitlements: `EntitlementService.resolve(orgId)` (015) returns an in-memory `OrgEntitlements` (status, seatAllowance, numeric limits, feature set), callable outside a request scope with an explicit org filter.

---

## R1 — Webhook event catalog (the single source of truth) — resolves C1 (catalog half)

**Decision.** Define a closed, versioned `WEBHOOK_EVENT_TYPES` union in `packages/shared/src/integrations.ts` (shared with the admin SPA so the subscription form offers exactly the subscribable types — Article XX). The MVP/V1 catalog, drawn ONLY from events owning features already emit/record:

| Event type | Source feature | Minimum non-sensitive payload (ids/type/timestamp only) |
| --- | --- | --- |
| `meeting.created` | 002 | meetingId, organizationId, type, startsAt, occurredAt |
| `meeting.updated` | 002 | meetingId, organizationId, occurredAt |
| `meeting.cancelled` | 002 | meetingId, organizationId, cancelledAt, occurredAt |
| `session.started` | 004 (`meeting.started`) | meetingId, mediaSessionId, organizationId, startedAt, occurredAt |
| `session.ended` | 004 (`meeting.ended`) | meetingId, mediaSessionId, organizationId, endedAt, occurredAt |
| `recording.ready` | 008 (recording finalized) | recordingId, meetingId, organizationId, occurredAt (NO media, NO URL) |
| `consent.accepted` | 012 | consentRecordId, subjectRef, policyKey, policyVersion, organizationId, occurredAt |

The catalog is the registration validator: a subscription to a type not in the union is rejected at registration with `400 VALIDATION_FAILED` (default-deny). `recording.ready` carries the recording REFERENCE only — never media, never a signed URL (data minimization + Article XIII).

**Rationale.** The feature-specific standing decision names these exact event types. The spec forbids re-implementing the source features; drawing from events they already emit honors the build order (we fan out, we do not produce). A closed shared union gives compile-time safety, OpenAPI enum exposure, and a contract-driven admin form.

**Alternatives rejected.** (a) An open/free-form event-type string — rejected: no default-deny on unknown types, no contract enum, drift between API and UI. (b) Deriving the catalog dynamically from the audit-action registry — rejected: audit actions are internal (`access.denied`, `branding.palette.clamped`) and far broader/more sensitive than what should be webhookable; the webhook catalog is a deliberate minimal public subset. (c) Including richer payloads (titles, participant lists) — rejected by data minimization (Article IV/XIII).

---

## R2 — Outbound delivery guarantees: signing, at-least-once, idempotency, retry/backoff, replay — resolves C1 (delivery half)

**Decision.**
- **Signing:** HMAC-SHA256 (`node:crypto`) over the **canonical JSON bytes** of the payload, using the subscription's signing secret. The signature + the idempotency key + a timestamp travel in headers (`X-VideoMeet-Signature: sha256=<hex>`, `X-VideoMeet-Event-Id: <idempotencyKey>`, `X-VideoMeet-Timestamp`). Canonicalization = `JSON.stringify` of a field-sorted object (the billing canonical-bytes precedent), so any mutation changes the bytes and breaks the signature.
- **Idempotency key:** one stable id PER (domain event) — the `WebhookDelivery.idempotencyKey`, reused across every retry of the same event→subscription so the receiver can de-duplicate. At-least-once (never exactly-once); the platform guarantees re-delivery, the receiver collapses duplicates.
- **Queue + dispatch:** a domain event fans out to one `WebhookDelivery` row per matching enabled subscription (status `PENDING`, `attempt=0`, `nextAttemptAt=now`). A `@Cron(EVERY_MINUTE)` `webhook-dispatch.sweeper` claims due rows with `SELECT … FOR UPDATE SKIP LOCKED` (the 002/015 pattern), POSTs via the `WebhookSenderPort`, and on outcome: success → `DELIVERED`; failure → increment `attempt`, set `nextAttemptAt = now + backoff(attempt)`, status `RETRYING`; at the bound → `FAILED` (not retried forever, still replayable). Every attempt appends a `WebhookDeliveryAttempt` row (status, http code, attempt#, timestamp).
- **Backoff:** exponential with jitter, `base * 2^(attempt-1)` capped, bounded by `WEBHOOK_MAX_ATTEMPTS` (env, default 6). Decided/executed server-side, bucketed by `nextAttemptAt`, missed-tick health-monitored (Article X).
- **Replay:** `POST …/deliveries/{id}/replay` mints a NEW `WebhookDelivery` for the same event+subscription (re-signed, same idempotency key), audited (`integration.delivery_replayed`).
- **Sender port:** `WebhookSenderPort` with a `MockWebhookSenderAdapter` (records the request, returns a configurable outcome) — NO live HTTP POST in tests; live POST is a prod adapter swap (the 008/015/016 mock-adapter precedent).

**Rationale.** Mirrors the proven inbound mechanics inverted for outbound; satisfies Articles X (server-authoritative, idempotent, bucketed, missed-tick) and XII (idempotency keys, safe retry). The standing scheduler (`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED`) is the repo default; BullMQ+Redis is deferred (plan Deferred dependencies) with no behavior change.

**Alternatives rejected.** (a) Synchronous in-request delivery — rejected: a slow/dead endpoint would block the event source (spec edge case "a dead endpoint never blocks the platform"). (b) Signing only the body without canonicalization (raw-body capture) — rejected: the billing precedent shows canonical re-serialization is robust under the JSON ValidationPipe without a custom raw-body parser. (c) Exactly-once delivery — rejected: impossible over unreliable receivers; the spec mandates at-least-once + idempotency keys. (d) Unbounded retries — rejected by the spec (bounded, then marked failed + replayable).

---

## R3 — Calendar sync: fill the 002 `CalendarSyncPort` with a real mock/no-live adapter — resolves C3 (calendar) + C7

**Decision.** Implement `MockCalendarSyncAdapter` behind the EXISTING `CalendarSyncPort` (`apps/api/src/meetings/calendar-sync.port.ts`), interface UNCHANGED:

```ts
interface CalendarSyncPort {
  pushMeeting(organizationId: string, meetingId: string): Promise<void>;   // create OR update (upsert)
  removeMeeting(organizationId: string, meetingId: string): Promise<void>; // cancel/remove
}
```

- The IntegrationsModule provides the binding and exports `CALENDAR_SYNC_PORT`; `MeetingsModule` imports `IntegrationsModule` and adds `{ provide: CALENDAR_SYNC_PORT, useExisting: MockCalendarSyncAdapter }` — the 011/015/016 rebinding precedent. The MeetingsService is NOT changed in interface; calendar reconciliation is invoked from the IntegrationsModule's event-bus subscriber (R1 fan-out) rather than injected into MeetingsService, so 002's code is untouched (cleaner than threading a new dependency into the meeting service). Both wirings satisfy "the real adapter fills the seam"; the event-bus route avoids editing 002 entirely.
- **Reconciliation mapping:** meeting `create` → `pushMeeting` (upsert creates the external entry + records a `CalendarSyncMapping`); meeting `update` → `pushMeeting` (upsert updates the mapped entry); meeting `cancel` → `removeMeeting` (cancels/removes; a cancelled meeting NEVER leaves an active external entry, mirroring 002's `.ics` cancelled-event behavior). The two-method port covers all three lifecycle actions; no new method, interface frozen (build-order obligation).
- **Mock provider:** the adapter writes/updates/removes rows in `CalendarSyncMapping` (organizationId, meetingId, connectionId, externalEventId, lastSyncedAt, state) instead of calling Google/Microsoft. A test asserts the port's `instanceof`/shape is unchanged and that each lifecycle action produces the right mapping transition.

**Rationale.** The build order requires filling the 002 seam with the real adapter without reshaping it. The port's two methods are sufficient because external calendars model "cancel" as remove and "update" as an idempotent upsert. Driving reconciliation from the event bus keeps 002 untouched and reuses the same fan-out that feeds webhooks.

**Alternatives rejected.** (a) Adding `updateMeeting`/`reconcile` methods to the port — rejected: changes the 002 interface (violates the build-order obligation). (b) Injecting the reconciler into MeetingsService — rejected: edits 002's service; the event-bus subscriber is non-invasive and matches how webhooks consume the same lifecycle. (c) Live OAuth tonight — rejected by the standing decision (mock/no-live).

---

## R4 — Machine auth model: API key AND OAuth client-credentials — resolves C2 (auth half)

**Decision.** Support BOTH credential types (the standing "and/or"):
- **API key:** presented as `Authorization: Bearer vmk_<keyId>.<secret>` (or `X-API-Key`). The guard parses the keyId, loads the `MachineCredential`, verifies the secret against the stored argon2id hash (R10), and on success synthesizes a `RequestActor`.
- **OAuth client-credentials:** a `@Public()` `POST /oauth/token` exchanges `client_id` + `client_secret` (a `MachineCredential` of kind `OAUTH_CLIENT`) for a short-lived access token (a signed JWT via the existing `TokenService`/jose, audience `public-api`, carrying credentialId + org + role). Public-API calls present `Authorization: Bearer <token>`; the guard verifies the JWT and resolves the credential.
- **New `MachineAuthGuard`** runs in the guard chain alongside `AuthGuard`. Resolution order: if a session JWT verifies → human actor (existing path); else if a machine credential/token verifies → MACHINE actor; else 401. A MACHINE actor sets `request.actor` with a synthetic `membership` (`{ organizationId: credential.organizationId, role: credential.mappedRole }`) so the UNCHANGED `PermissionsGuard` authorizes it identically to a human of that role. A revoked/expired credential → 401/`INVALID_TOKEN` (default-deny).

**Rationale.** Both forms serve different integrators (simple key vs OAuth-native) with NO separate privilege path — both resolve to the same `RequestActor`/`PermissionsGuard`. Reusing `TokenService` (jose JWT) for OAuth tokens avoids new crypto. The synthetic-actor approach means the public API IS the existing contract under the existing authorization — zero parallel authz code (Article XI/VI).

**Alternatives rejected.** (a) API key only — rejected: standing decision says "and/or"; OAuth-native integrators expected. (b) A separate guard chain / separate permission set for machines — rejected: that is the "separate privilege path" the spec forbids. (c) Long-lived OAuth tokens — rejected: short-lived tokens limit blast radius; the credential remains the revocation point.

---

## R5 — Mapping a credential to RBAC + entitlements; no escalation; Auditor stays read-only — resolves C2/C5

**Decision.** A `MachineCredential` carries a `mappedRole: OrgRole` (one of the six) and an OPTIONAL `permissionSubset: Permission[]` (a subset of that role's permissions). Authorization at call time:
1. `PermissionsGuard` checks the route's `@RequirePermission` against `ROLE_PERMISSIONS[mappedRole]` (the synthetic membership) — identical to a human.
2. If `permissionSubset` is non-empty, the guard ALSO requires the attempted permission ∈ subset (a further narrowing, never a broadening) — implemented as an additive check the guard reads from the machine actor.
3. Entitlement-gated operations call the SAME `EntitlementService.resolve(org)` the app uses; an operation outside the org's entitlements is denied identically.
- **No escalation at issue (FR-007/C5):** the issuing service rejects (`403 INTEGRATION_SCOPE_EXCEEDS_ISSUER`) any `mappedRole`/subset broader than (a) the org's entitlements or (b) the issuer's own authority — an Admin cannot mint an Owner-mapped credential; a non-`integration:manage` holder cannot issue at all.
- **Auditor stays read-only:** an `AUDITOR`-mapped credential inherits `ROLE_PERMISSIONS.AUDITOR` (read-only; nothing in `MUTATING_PERMISSIONS`) automatically — a mutating call is denied by the unchanged guard. No special-casing needed; the matrix invariant carries through.

**Rationale.** Reuses the single authorization model (Article VI, XI). Bounding scope by the issuer's authority preserves separation of duties through the API (an Admin-issued credential can never out-rank the Admin). The Auditor-read-only invariant is inherited for free because the credential maps to the same matrix.

**Alternatives rejected.** (a) Arbitrary permission lists not tied to a role — rejected: breaks "maps to the six-role matrix" and risks crafting an impossible/over-broad set. (b) Letting a credential exceed its issuer "for convenience" — rejected directly by C5/Article VI. (c) Re-implementing entitlement checks for machines — rejected: must be the SAME check (no API-only entitlement).

---

## R6 — Rate limiting on the public API, within entitlements — resolves C2 (rate-limit half)

**Decision.** A `RateLimitGuard` (after auth) applies a **token-bucket** keyed by `credentialId` (falling back to org). The bucket size/refill is derived from the org's plan entitlement — `EntitlementService.resolve(org)` exposes a numeric `apiRateLimitPerMinute` (added to the entitlement limit set as a new optional key with a safe-permissive default when absent). Over-limit → `429 RATE_LIMIT_EXCEEDED` with a typed body (`retryAfterSeconds`, `limit`) and a `Retry-After` header (never an opaque 500). Within-limit calls pass. The counter is an in-memory per-instance bucket for V1 (documented single-instance assumption); a Redis-backed shared bucket is the scale escalation behind the same guard (no behavior change), recorded alongside the BullMQ deferral.

**Rationale.** Protects platform stability and enforces fair use within the plan (FR-005/SC-010). A typed 429 + `Retry-After` is the clear, non-opaque response the spec requires. Deriving the limit from entitlements keeps one source of truth for plan allowances (015).

**Alternatives rejected.** (a) No rate limiting — rejected by FR-005. (b) A fixed global limit ignoring the plan — rejected: must respect the entitlement-derived allowance. (c) Mandating Redis now — rejected: in-memory satisfies V1 behavior; the guard seam makes Redis a drop-in (Deferred dependencies).

---

## R7 — Public API = the existing OpenAPI contract; how external developers consume it — resolves C2 (contract identity)

**Decision.** No parallel API. The public API is the single `@nestjs/swagger`-generated OpenAPI 3.1 document already emitted (`pnpm --filter @repo/api openapi:emit`). This feature ADDS to that same contract: (a) the machine-auth security schemes (apiKey + OAuth2 clientCredentials) declared via `DocumentBuilder`, and (b) the owned integration-config endpoints (credentials, webhooks, calendar, inbound). The published contract IS the developer reference (a standalone portal is out of scope). The admin SPA continues to consume the regenerated `@repo/api-client` (Article XIX); after the API change, `pnpm --filter @repo/api-client generate` regenerates + commits `packages/api-client/src/schema.ts`.

**Rationale.** Article XI: one machine-readable contract, source of truth; Article XIX: generated clients only. Adding security schemes + endpoints to the existing doc keeps the public API literally the same contract.

**Alternatives rejected.** (a) A hand-written public-API spec — rejected (Article XI). (b) A separate `/public/v1/*` surface duplicating capabilities — rejected: that is a parallel API + a separate privilege path.

---

## R8 — Two-way calendar conflict resolution — resolves C4

**Decision.** **VideoMeet is the authority for VideoMeet-owned meetings (authority/last-writer-wins, deterministic).** On a sync conflict (the same mapped meeting changed on both sides), reconciliation overwrites the external entry to match the VideoMeet meeting's resolved state — never an ambiguous/order-dependent merge. A cancelled meeting always reconciles to cancel/remove. Inbound calendar callbacks (R9) are Zod-validated before use; an inbound change to a VideoMeet-owned mapped meeting is recorded but does NOT override VideoMeet state (the authority rule); a conflict resolution is audited (`integration.calendar_reconciled` with a conflict marker).

**Rationale.** Matches 002's model (the meeting's resolved state is the source of truth; the calendar/`.ics` mirrors it). Article XII forbids silently coercing invalid transitions; a defined deterministic rule (not a merge) satisfies it. Article X makes reconciliation server-authoritative.

**Alternatives rejected.** (a) External-calendar-wins — rejected: would let an external edit override VideoMeet's authoritative meeting state. (b) Field-level merge — rejected: order-dependent/ambiguous, the spec forbids it. (c) Manual conflict UI — V2 scope creep; the deterministic rule is sufficient and auditable.

---

## R9 — Inbound third-party boundary: validate, authenticate, exactly-once — resolves the US5 hardening

**Decision.** Every inbound endpoint (calendar callback, future connector inputs) is `@Public()` and: (1) verifies a signature/credential of the SENDER (never trusts self-asserted identity) before any logic; (2) Zod-validates the payload at the boundary (`packages/shared/src/integrations.ts` schemas) — malformed/unverifiable → `400 VALIDATION_FAILED`/`401`, not acted upon; (3) maps to org via a STORED ref (the `CalendarConnection`/`Connector` row), never a client-supplied org id; (4) processes exactly-once via a unique `ProcessedInboundEvent (source, externalEventId)` ledger row inside the apply transaction — a duplicate is a caught `P2002` no-op; (5) an unknown/cross-tenant reference is IGNORED (never creates/mutates a row). Mirrors the billing/notification inbound precedents exactly.

**Rationale.** Article XVII (boundary validation before business logic), Article XII (exactly-once via idempotency ledger), Article VII (org from stored ref, cross-tenant ignored). Reusing the two existing inbound precedents minimizes new surface and risk.

**Alternatives rejected.** (a) Trusting the payload's org id — rejected (tenant isolation). (b) Validating after partial processing — rejected (Article XVII: before any logic). (c) No idempotency ledger — rejected: duplicates would double-effect.

---

## R10 — Credential & signing-secret storage: hashed at rest, shown once, never logged — resolves the US4 security core

**Decision.**
- **API-key / OAuth client secrets:** hashed at rest with **argon2id** via the existing `PasswordService` precedent (feature 001) — one-way; the plaintext is generated server-side, returned EXACTLY ONCE in the issue response, and never stored or re-readable. Verification hashes the presented secret and compares. The stored column is named `secretHash` so pino redaction (`*.passwordHash`/`*.secret` style) and the audit `FORBIDDEN_KEY` scrub never expose it.
- **Webhook signing secret:** generated server-side (32 random bytes, base64); stored hashed/secured. Because the platform must RE-USE the signing secret to compute every HMAC, it is stored **encrypted-at-rest** (AES-256-GCM via the established `*_ENC_KEY` env pattern, e.g. `RECORDING_ENC_KEY`) rather than one-way hashed — a one-way hash cannot sign. It is shown once at registration, never logged, decrypted only in-process at signing time. (Distinguished from auth secrets which CAN be one-way hashed because we only verify, never reproduce, them.)
- **Redaction:** all secret fields use names already in the pino `redact` list or are added to it; secrets are NEVER placed in an audit record (only a credential reference/last-4 hint), enforced by the `FORBIDDEN_KEY` scrub.

**Rationale.** Auth secrets are verify-only → one-way hash (strongest). Signing secrets must be reproducible to sign → reversible encryption-at-rest is the correct, minimal-exposure choice (the recording/branding enc-key precedent). Both honor "hashed/encrypted at rest, never logged" (FR-008/FR-027, Article XIII).

**Alternatives rejected.** (a) One-way hashing the signing secret — rejected: HMAC needs the secret value; a hash cannot sign. (b) Plaintext storage of any secret — rejected (Article XIII/IV). (c) Re-showing a secret after issue — rejected: shown once is the security guarantee.

---

## R11 — Audit emission for every integration action — resolves C6

**Decision.** Add an `INTEGRATION_ACTIONS` registry to `@repo/shared/src/audit.ts` and typed constructors in `apps/api/src/integrations/integration-events.ts` (the `*-events.ts` precedent), then add `...INTEGRATION_ACTIONS` to `AuditRecorder.KNOWN_ACTIONS`. Actions (facts/refs only, NEVER a secret):

```
integration.credential_issued | _rotated | _revoked | _scope_set
integration.webhook_subscription_created | _updated | _deleted
integration.webhook_delivery_succeeded | _failed | _replayed
integration.calendar_connected | _disconnected | _reconciled
integration.connector_connected | _disconnected
integration.inbound_rejected            (malformed/unverifiable/cross-tenant)
integration.access_denied               (machine-credential default-deny; otherwise the standard access.denied)
```

The audit write joins the same transaction as the state change (the in-tx atomic-emit pattern) so there is NO unaudited path — an action that cannot be audited is rejected. Secrets are excluded structurally and scrubbed.

**Rationale.** Article XIV + C6: every trust-relevant integration action goes to the 009 hash-chained log through the established `AuditPort`; no parallel store; no secret in the trail; the in-tx emit guarantees no-unaudited-path (FR-024/SC-011).

**Alternatives rejected.** (a) A separate integration audit table — rejected (no parallel audit store; 009 owns integrity). (b) Best-effort (post-commit) audit — rejected: a crash between commit and audit leaves an unaudited action; in-tx emit prevents it.

---

## R12 — Naming, error codes, and DTO/validation conventions

**Decision.** Reuse the repo conventions verbatim:
- Error codes added to `apps/api/src/common/error-codes.ts` (clients branch on `code`): `INTEGRATION_SCOPE_EXCEEDS_ISSUER` (403), `CREDENTIAL_REVOKED`/`CREDENTIAL_EXPIRED` (401), `UNKNOWN_EVENT_TYPE` (400, also surfaced via VALIDATION_FAILED), `WEBHOOK_SUBSCRIPTION_DISABLED` (409), `DELIVERY_NOT_REPLAYABLE` (409), `CALENDAR_ALREADY_CONNECTED` (409), `CALENDAR_NOT_CONNECTED` (409), `RATE_LIMIT_EXCEEDED` (429), `INBOUND_VALIDATION_FAILED` (400). Existing `PERMISSION_DENIED` (403), `INVALID_TOKEN` (401), `NOT_FOUND` (404), `VALIDATION_FAILED` (400) reused.
- Owned endpoints: class-validator DTOs under the global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform), `@ApiProperty({ type: … })` explicit (the no-decorator-metadata gotcha). Inbound third-party payloads: Zod (the external-payload rule).
- Routes: org-scoped admin surfaces under `/orgs/{orgId}/integrations/…` with `@OrgScoped() + @RequirePermission('integration:read' | 'integration:manage')`; public API + inbound under `@Public()` with the machine-auth/HMAC guard.

**Rationale.** Consistency with 001–018 keeps the contract uniform and the gates green.

**Alternatives rejected.** Inventing a new error-shape or a non-`/orgs/{orgId}` admin route prefix — rejected: breaks the established client contract and the `@OrgScoped` mechanism.
