# Contracts — Personal-Data Breach Notification (022)

**OpenAPI-first** (Article XI). Every route below is implemented in `apps/api/src/breach/breach.controller.ts` with `class-validator` DTOs (`dto/breach-incident.dto.ts`) + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client/src/schema.ts` (`pnpm --filter @repo/api-client generate`). **The machine-readable contract is that emitted document + `schema.ts`; this README is the human-readable per-feature excerpt** read from the real controller + DTO files.

## Surface

All routes live on one controller (`@ApiTags('breach')`, `@Controller('orgs/:orgId')`) and form a single lifecycle plane:

| File | Surface |
| --- | --- |
| [breach-incidents.md](./breach-incidents.md) | File / assess / notify / close + list / get the org's breach-incident register + per-incident evidence ledger |

## Conventions

- **Base path:** `/orgs/{orgId}/breach-incidents…`, all `@OrgScoped()`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id or a foreign incident id → **404 `BREACH_INCIDENT_NOT_FOUND`** (indistinguishable from nonexistent — Article VII).
- **Auth:** the human Bearer session token (001). The lifecycle service is a **singleton**, so the controller resolves `organizationId` + the `RequestActor` from the guard-populated request and passes them explicitly; the service scopes every query by `organizationId` itself.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 VALIDATION_FAILED**.
- **Idempotency (Article XII):** `notify` is idempotent — a re-fire produces no second send and no duplicate ledger row (the `BreachNotification.dedupeKey` + the 016 `NotificationLog.dedupeKey` unique guards). `close` is an idempotent 200 no-op on an already-CLOSED incident.
- **Audit (Article XIV):** every transition emits through the 009 hash-chained `AuditRecorder` — `breach.incident_opened`, `breach.assessed`, `breach.board_notified`, `breach.principals_notified`, `breach.incident_closed`. Payloads carry ids / the human `reference` / status / severity / class **labels** / counts ONLY — never the description body, a recipient address, or a principal-identity list.
- **Delivery (Article XI):** notices go through the UNCHANGED 016 `NotificationDeliveryService.deliver` (`BREACH_BOARD_NOTICE`, `BREACH_PRINCIPAL_NOTICE`, `auditNotable: true`); no-live-send. The Board recipient is the synthetic `BREACH_BOARD_NOTICE_ADDRESS`.

## Permissions used / added

| Permission | Roles | Mutating? | Privileged (MFA)? |
| --- | --- | --- | --- |
| `breach:read` (NEW) | Owner, Admin, Auditor | No (never in `MUTATING_PERMISSIONS` — Auditor read-only invariant) | No |
| `breach:manage` (NEW) | Owner, Admin | Yes | Yes (MFA-gated; in `PRIVILEGED_PERMISSIONS`) |

| Route | Permission |
| --- | --- |
| `POST /orgs/{orgId}/breach-incidents` | `breach:manage` |
| `GET /orgs/{orgId}/breach-incidents` | `breach:read` |
| `GET /orgs/{orgId}/breach-incidents/{id}` | `breach:read` |
| `POST /orgs/{orgId}/breach-incidents/{id}/assess` | `breach:manage` |
| `POST /orgs/{orgId}/breach-incidents/{id}/notify` | `breach:manage` |
| `POST /orgs/{orgId}/breach-incidents/{id}/close` | `breach:manage` |

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `BREACH_NOT_ASSESSED` | 409 | `notify` on an `OPEN` (un-assessed) incident — nothing dispatched, no ledger row (default-deny) |
| `BREACH_INVALID_STATE` | 409 | An invalid lifecycle transition (e.g. assess/notify on a `CLOSED` incident) |
| `BREACH_INCIDENT_NOT_FOUND` | 404 | The incident does not exist OR belongs to another org (tenant isolation) |

Existing reused: `PERMISSION_DENIED` (403), `MFA_ENROLLMENT_REQUIRED` (403), `INVALID_TOKEN` (401), `VALIDATION_FAILED` (400).
