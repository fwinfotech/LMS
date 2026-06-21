# Contracts — Data-Principal Rights-Request Portal (021)

**OpenAPI-first** (Article XI). Every route below is implemented in `RightsRequestAdminController` with `class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is emitted to `apps/api/openapi.json` and the typed client regenerated into `packages/api-client` (`pnpm --filter @repo/api-client generate`). **The machine-readable contract is that emitted `openapi.json` / `packages/api-client/src/schema.ts`** — this README is the human-readable per-feature excerpt, read from the real controller (`apps/api/src/rights/rights-request-admin.controller.ts`) and DTOs (`apps/api/src/rights/dto/rights-request.dto.ts`).

## Surface

One controller, `@ApiTags('rights')`, `@Controller('orgs/:orgId')` — six routes, all `@OrgScoped()`. There is **no public/inbound surface** in this slice (no self-service submission — that is a descoped follow-up).

| Method | Path | Permission | Request DTO | Response | Success |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/orgs/{orgId}/rights-requests` | `consent:manage` | `CreateRightsRequestDto` | `RightsRequestDetailDto` | **201** |
| `GET` | `/orgs/{orgId}/rights-requests` | `consent:read` | `ListRightsRequestsQueryDto` (query) | `RightsRequestListDto` | **200** |
| `GET` | `/orgs/{orgId}/rights-requests/{id}` | `consent:read` | — | `RightsRequestDetailDto` | **200** |
| `POST` | `/orgs/{orgId}/rights-requests/{id}/verify-identity` | `consent:manage` | — (empty body) | `RightsRequestDetailDto` | **200** |
| `POST` | `/orgs/{orgId}/rights-requests/{id}/fulfil` | `consent:manage` | — (empty body) | `RightsRequestDetailDto` | **200** |
| `POST` | `/orgs/{orgId}/rights-requests/{id}/reject` | `consent:manage` | `RejectRightsRequestDto` | `RightsRequestDetailDto` | **200** |

## Conventions

- **Base path / tenant isolation:** org-scoped under `/orgs/{orgId}` with `@OrgScoped()`. The `PermissionsGuard` binds `{orgId}` to the actor's ACTIVE membership; a foreign org id or an `:id` in another org → **404 RIGHTS_REQUEST_NOT_FOUND** (indistinguishable from nonexistent — Article VII). Reads/writes go through `TenantPrismaService`.
- **RBAC (reused, no new permission):** reads need `consent:read` (Owner / Admin / Auditor — non-mutating, so the Auditor-read-only invariant holds); lifecycle writes need `consent:manage` (Owner / Admin, MFA-gated). A non-permitted caller → **403 PERMISSION_DENIED**.
- **Validation:** global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform). A bad body/param → **422 VALIDATION_FAILED** (the service raises `UNPROCESSABLE_ENTITY` for subject mismatches; pipe-level whitelist failures are 400).
- **Idempotency (Article XII):** verify/fulfil/reject are guarded `updateMany` flips + a natural-key transition ledger (`@@unique([requestId, toStatus])`). A re-verify / re-fulfil / re-reject returns the current row as a no-op.
- **Audit (Article XIV):** every lifecycle change emits through the 009 `AuditRecorder` (`rights_request.received | identity_verified | fulfilled | rejected`) and the overdue sweeper emits `rights_request.overdue` (SYSTEM). Payloads are **PII-free** (ids / requestType / pseudonymous subjectKey / status / method / rejectionReason only).

## Request DTOs

### `CreateRightsRequestDto` (intake)

| Field | Type | Rules |
| --- | --- | --- |
| `requestType` | `'ACCESS' \| 'CORRECTION' \| 'ERASURE' \| 'WITHDRAWAL'` | required (`@IsIn`) |
| `subjectType` | `'ACCOUNT' \| 'GUEST'` | required (`@IsIn`) |
| `subjectAccountId` | uuid | optional; **required when `subjectType=ACCOUNT`** (else 422) |
| `subjectGuestId` | uuid | optional; **required when `subjectType=GUEST`** (else 422) |
| `subjectContactHint` | string ≤120 | optional; PII-MINIMIZED (masked) — never a full email/phone |
| `reason` | string ≤500 | optional; PII-free |

The server derives `subjectKey` (`acct:<id>` | `guest:<id>`) and sets `dueAt` = `createdAt + RIGHTS_REQUEST_SLA_DAYS`; neither is client-settable.

### `ListRightsRequestsQueryDto` (register filter)

| Field | Type | Rules |
| --- | --- | --- |
| `status` | `RightsRequestStatus` | optional (`@IsIn`) |
| `requestType` | `RightsRequestType` | optional (`@IsIn`) |
| `subjectKey` | string ≤120 | optional; filter to one subject |

### `RejectRightsRequestDto`

| Field | Type | Rules |
| --- | --- | --- |
| `reason` | string 1–500 | required; PII-free rejection reason |

> `verify-identity` and `fulfil` take **no body** (the verification is delegated to the port; the request id in the path is the whole input).

## Response DTOs

### `RightsRequestSummaryDto` (register row)
`id`, `requestType`, `status`, `subjectType`, `subjectKey`, `dueAt` (ISO), `overdue` (bool — true once the SLA deadline passed without a terminal outcome), `createdAt` (ISO).

### `RightsRequestListDto`
`{ items: RightsRequestSummaryDto[] }` — newest first.

### `RightsRequestDetailDto` (full view)
The summary fields plus `subjectAccountId`, `subjectGuestId`, `subjectContactHint`, `reason`, `identityVerifiedAt`, `identityVerificationMethod`, `fulfilledAt`, `rejectedAt`, `rejectionReason`, `erasureExecutionId`, and `transitions: RightsRequestTransitionDto[]`.

### `RightsRequestTransitionDto` (append-only ledger entry)
`id`, `fromStatus` (nullable — null for the initial RECEIVED), `toStatus`, `actorType` (`'ACCOUNT' \| 'SYSTEM'`), `note` (nullable, PII-free), `createdAt` (ISO).

## Error codes (in `apps/api/src/common/error-codes.ts`)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `RIGHTS_REQUEST_NOT_FOUND` | 404 | Unknown rights-request id OR another org's (indistinguishable — tenant isolation) |
| `RIGHTS_REQUEST_NOT_VERIFIED` | 409 | `fulfil` attempted before `IDENTITY_VERIFIED` (NO-FULFIL-BEFORE-VERIFY) — nothing erased, no FULFILLED transition; also used for other invalid transitions (e.g. verify/reject of a terminal row) |
| `VALIDATION_FAILED` | 422 / 400 | Subject id missing for the declared `subjectType` (422); pipe-level body/param violation (400) |
| `PERMISSION_DENIED` | 403 | Caller lacks `consent:read`/`consent:manage` (e.g. an Auditor attempting a write) |

## Authorization matrix (negative tests, SC-004)

| Actor | create / verify / fulfil / reject | list / get |
| --- | --- | --- |
| Owner (MFA) | ✅ | ✅ |
| Admin (MFA) | ✅ | ✅ |
| Auditor | ❌ 403 PERMISSION_DENIED | ✅ |
| Host / Assistant / Participant | ❌ 403 | ❌ 403 |
| Cross-org actor | ❌ 404 | ❌ 404 |
