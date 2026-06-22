# Contracts — Verified Party/Witness Identity (029)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). **This README is the human-readable per-feature excerpt; the machine-readable contract is the emitted `apps/api/openapi.json` / `packages/api-client/src/schema.ts`.**

This feature OWNS three direct endpoints (one admin read + two `@Public()` participant routes) and changes the BEHAVIOR of two existing seams it rebinds (no new route, no response-shape change):

- the media `mintToken` boundary — now refuses **403 `IDENTITY_REQUIRED`** on an unverified subject of an identity-gated meeting (the `JOIN_IDENTITY_GATE_PORT` rebind);
- the host required-step satisfy for `IDENTITY_CHECK` — now refused **403 `REQUIRED_STEP_BYPASS_DENIED`** until a subject is VERIFIED, then satisfies with `satisfactionSource: "IDENTITY_VERIFIED"` (the `IDENTITY_VERDICT_PORT` rebind).

## Surfaces

| File | Surface |
| --- | --- |
| [identity-verification.md](./identity-verification.md) | The owned routes: `@Public()` participant verify + status, and the `@OrgScoped` admin evidence list; plus the two rebound gate behaviors |

## Controllers (source of truth)

| Controller | Base path |
| --- | --- |
| `IdentityVerificationController` (`apps/api/src/verified-identity/identity-verification.controller.ts`) | `session/:meetingId/identity` (`@Public()`) |
| `IdentityVerificationAdminController` (`apps/api/src/verified-identity/identity-verification-admin.controller.ts`) | `orgs/:orgId` (`@OrgScoped`) |

## Endpoints

| Method | Path | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `POST` | `/session/{meetingId}/identity/verify` | `@Public()` (002 session token in-handler) | `VerifyIdentityDto` | `IdentityVerificationDto` (200) |
| `GET` | `/session/{meetingId}/identity/status` | `@Public()` (session token, Bearer or `?sessionToken=`) | — | `IdentityVerificationDto \| null` (200) |
| `GET` | `/orgs/{orgId}/meetings/{meetingId}/identity-verifications` | `@OrgScoped` + `@RequirePermission('consent:read')` | — | `IdentityVerificationListDto` (200) |

### Behavior changed at rebound seams (not new routes)

| Existing route | New gate behavior |
| --- | --- |
| `POST /session/{meetingId}/media/token` (004) | After `requireConsent`, consults `JOIN_IDENTITY_GATE_PORT`; an identity-gated meeting with an unverified subject → **403 `IDENTITY_REQUIRED`** + `identity_verification.join_denied`, no credential minted. A meeting without an `IDENTITY_CHECK` step is unaffected. |
| `POST /session/{meetingId}/required-steps/IDENTITY_CHECK/satisfy` (011) | `evaluateVerdict` consults `IDENTITY_VERDICT_PORT`; `BLOCKED` (no subject VERIFIED) → **403 `REQUIRED_STEP_BYPASS_DENIED`**, step stays `PENDING`. Once any subject is VERIFIED → satisfies, `satisfactionSource: "IDENTITY_VERIFIED"`. |

## Conventions

- **Public participant surface:** `@Public()` controller; the 002 `guest_session` / `meeting_host` token is verified **in the handler** by `IdentityVerificationService` via `TokenService`, scoped by the token's `org` claim through the RAW global `PrismaClient` (never `TenantPrismaService`). The token's meeting must match the path `:meetingId` (and a guest's stored org must match the claim) — otherwise **403 `INVALID_TOKEN`**. The subject acts for THEMSELVES.
- **Admin evidence surface:** `@OrgScoped` binds `:orgId` to the actor's ACTIVE membership; `@RequirePermission('consent:read')` admits Owner / Admin / Auditor (the SAME read permission the consent-evidence plane uses — NO new RBAC permission). A non-permitted caller → **403**; a foreign `:orgId` / `:meetingId` → an empty list (tenant isolation).
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **400 `VALIDATION_FAILED`**.
- **Idempotency (Article XII):** `verify` is idempotent on `@@unique([organizationId, meetingId, subjectKey])` — a duplicate verify returns the SAME row with no second `started` event.
- **Audit (Article XIV):** `identity_verification.started | verified | rejected | join_denied` emit through the 009 `AuditRecorder`, PII-free (ids / `meetingId` / `subjectKey` / status / a PII-free `method` / a PII-free reason — NEVER a document image/number/name). The `GET /status` self-read is NOT audited.

## Permissions used / added

| Permission | Roles | Mutating? | New? |
| --- | --- | --- | --- |
| `consent:read` (REUSED) | Owner, Admin, Auditor | No | No — reuses the consent-evidence read permission for the identity evidence list |

The participant verify/status routes are `@Public()` (no RBAC permission; authenticated by the in-handler 002 session token).

## DTO shapes (`apps/api/src/verified-identity/dto/identity-verification.dto.ts`)

**`VerifyIdentityDto`** (request) — `sessionToken: string` (required, ≤4096; the 002 token, verified in-handler), `challenge?: string` (optional ≤200; a PII-free proofing/method label — NEVER a document number/image), `correlationId?: string` (optional ≤200).

**`IdentityVerificationDto`** (response) — `id: uuid`, `meetingId: uuid`, `subjectKey: string` (`'acct:<id>' | 'guest:<id>'`), `status: 'PENDING' | 'VERIFIED' | 'REJECTED'`, `method: string | null` (PII-free label), `rejectedReason: string | null` (PII-free label), `verifiedAt: date-time | null`, `createdAt: date-time`. **PII-free** — carries no `subjectAccountId` / `subjectGuestId` / document fields.

**`IdentityVerificationListDto`** (admin response) — `meetingId: uuid`, `verifications: IdentityVerificationDto[]`.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `IDENTITY_REQUIRED` | 403 | Media mint refused: an identity-gated meeting subject has no standing VERIFIED record (default-deny). Records `identity_verification.join_denied`. |
| `REQUIRED_STEP_BYPASS_DENIED` | 403 | Host satisfy of `IDENTITY_CHECK` refused while the verdict is `BLOCKED` (no subject VERIFIED). |
| `INVALID_TOKEN` | 403 | The session token is invalid for this meeting (does not resolve, or its meeting ≠ the path). |
| `VALIDATION_FAILED` | 400 | A bad request body/param (global `ValidationPipe`). |
| `PERMISSION_DENIED` | 403 | The admin evidence read by a caller lacking `consent:read`. |

All reuse existing platform codes — this feature adds NO new error code.
