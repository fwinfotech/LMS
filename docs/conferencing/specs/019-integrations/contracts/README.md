# Contracts — Integrations (019)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). `apps/admin` consumes **`@repo/api-client` only** (Article XIX) and mocks HTTP from the contract via MSW (Article XX). **The public API IS this same contract** (R7) — there is no parallel surface; this feature adds machine-auth security schemes + the owned integration-config endpoints to the one document.

## Surfaces

| File | Surface |
| --- | --- |
| [public-api-auth.md](./public-api-auth.md) | Machine auth: API key + OAuth client-credentials → the same RBAC/entitlements (no escalation); rate limiting |
| [credentials.md](./credentials.md) | Issue / scope / rotate / revoke / list machine credentials (Owner/Admin) |
| [webhooks.md](./webhooks.md) | Webhook subscriptions: register / enable / disable / delete (Owner/Admin) + the event catalog |
| [webhook-deliveries.md](./webhook-deliveries.md) | Delivery log read + replay (Owner/Admin) + the signed-payload format |
| [calendar.md](./calendar.md) | Calendar connect / disconnect + reconcile (the 002 port, mock/no-live) |
| [inbound.md](./inbound.md) | Inbound third-party callbacks (public, signed, Zod-validated, exactly-once) |

## Conventions

- **Base path (owned admin surfaces):** org-scoped under `/orgs/{orgId}/integrations/…` with `@OrgScoped()` + `@RequirePermission('integration:read' | 'integration:manage')`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id → **404 NOT_FOUND** (indistinguishable from nonexistent — Article VII). Tenant-owned reads/writes go through `TenantPrismaService`.
- **Public API (the existing contract):** all the app's existing endpoints are callable by a machine credential under the machine-auth security schemes (see public-api-auth.md). The credential resolves a synthetic actor; the SAME `PermissionsGuard` + `EntitlementService` authorize it — no API-only path.
- **Public/inbound routes:** `@Public()` controllers authenticated by a verifiable signature/credential of the SENDER (never self-asserted identity) + Zod validation BEFORE any logic (Article XVII); mapped to org via a STORED ref; exactly-once via a unique ledger.
- **Auth:** human admin routes use the Bearer session token (001). Machine calls use `Authorization: Bearer vmk_<keyId>.<secret>` (API key) or `Authorization: Bearer <oauth-jwt>`. Missing/invalid/revoked/expired → **401 INVALID_TOKEN** / **401 CREDENTIAL_REVOKED** / **401 CREDENTIAL_EXPIRED**.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 VALIDATION_FAILED** (or a specific code below). Inbound third-party payloads use Zod.
- **Idempotency (Article XII):** outbound deliveries carry a stable idempotency key (reused across retries + replay); inbound processing is exactly-once via the unique `ProcessedInboundEvent (source, externalEventId)` ledger.
- **Audit (Article XIV):** every credential change, subscription change, delivery outcome, replay, calendar connect/disconnect/reconcile, and inbound rejection emits through the 009 `AuditRecorder` **in the same transaction** as the state change (no unaudited path, FR-024) with **no secret** in the record.
- **Redaction (Article XIII):** API-key/OAuth secrets are one-way hashed (`secretHash`); the webhook signing secret is encrypted-at-rest (`signingSecretEnc`); plaintext is shown **once** at issue and never logged or audited.

## Permissions used / added

| Permission | Roles (FR-017 matrix) | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `integration:read` (NEW) | Owner, Admin, Auditor | No (never in `MUTATING_PERMISSIONS` — Auditor read-only invariant) | No |
| `integration:manage` (NEW) | Owner, Admin | Yes | Yes (MFA-gated, the privileged-rows precedent) |

Machine credentials do NOT get a new permission — they map to one of the six roles and inherit that role's permissions (R5). The public-API authorization is the existing per-endpoint `@RequirePermission` of each app endpoint.

## Error codes (added to `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `INTEGRATION_SCOPE_EXCEEDS_ISSUER` | 403 | Credential scope broader than the org's entitlements or the issuer's authority (no escalation at issue) |
| `CREDENTIAL_REVOKED` | 401 | A revoked credential/token was presented (default-deny) |
| `CREDENTIAL_EXPIRED` | 401 | An expired/rotated-out credential was presented (default-deny) |
| `UNKNOWN_EVENT_TYPE` | 400 | A subscription requested a type not in the event catalog (default-deny) |
| `WEBHOOK_SUBSCRIPTION_DISABLED` | 409 | An action requires an ENABLED subscription |
| `DELIVERY_NOT_REPLAYABLE` | 409 | Replay of a delivery that cannot be replayed (e.g. soft-deleted subscription) |
| `CALENDAR_ALREADY_CONNECTED` | 409 | A second CONNECTED connection for the same (org, provider) |
| `CALENDAR_NOT_CONNECTED` | 409 | A reconcile/disconnect with no CONNECTED connection |
| `RATE_LIMIT_EXCEEDED` | 429 | Per-credential/org rate limit exceeded (typed body + `Retry-After`) |
| `INBOUND_VALIDATION_FAILED` | 400 | An inbound third-party payload failed signature/Zod validation |

Existing reused: `PERMISSION_DENIED` (403), `MFA_ENROLLMENT_REQUIRED` (403), `INVALID_TOKEN` (401), `NOT_FOUND` (404), `VALIDATION_FAILED` (400).
