# Contract — Identity verification (FR-001…FR-008; US1, US2, US3)

The participant proofing surface + the admin evidence read, plus the two rebound gate behaviors. The two `@Public()` participant routes authenticate the 002 session token **in the handler** (never an RBAC actor); the admin read is `@OrgScoped` + `@RequirePermission('consent:read')`. Identity is established through the deterministic `IDENTITY_PROOFING_PORT` mock (no live IDV, no PII). Every state change audits PII-free through the 009 recorder.

Controllers: `IdentityVerificationController` (`session/:meetingId/identity`, `@Public()`) and `IdentityVerificationAdminController` (`orgs/:orgId`, `@OrgScoped`).

## `POST /session/{meetingId}/identity/verify` — run my proofing ceremony (`@Public()`)

Runs the proofing ceremony for the calling subject (US1). Idempotent: a duplicate verify for the same `(org, meeting, subject)` returns the SAME row with no second `started` event. The DB state-guard refuses any revert from VERIFIED.

**Request** (`VerifyIdentityDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `sessionToken` | string (≤4096) | required; the 002 `guest_session` / `meeting_host` token, verified in-handler |
| `challenge` | string (≤200) | optional, nullable; a PII-free proofing/method label — NEVER a document number/image. The mock REJECTS the reserved value `MOCK_REJECT`, VERIFIES everything else |
| `correlationId` | string (≤200) | optional; flows from `x-correlation-id` |

**Response 200** (`IdentityVerificationDto`):

```jsonc
{
  "id": "uuid",
  "meetingId": "uuid",
  "subjectKey": "guest:<id>",        // 'acct:<id>' | 'guest:<id>'
  "status": "VERIFIED",              // PENDING | VERIFIED | REJECTED
  "method": "MOCK_AUTO",             // PII-free label (null until set); 'MOCK_REJECT' on reject
  "rejectedReason": null,            // PII-free label; set only on REJECTED ('MOCK_REJECT')
  "verifiedAt": "2026-06-21T…",      // set on PENDING → VERIFIED; null otherwise
  "createdAt": "2026-06-21T…"
}
```

**Behavior / audit:** first call creates the `PENDING` row and emits `identity_verification.started` ONCE; the terminal transition emits `identity_verification.verified` (status VERIFIED, method) OR `identity_verification.rejected` (status REJECTED, reason). All PII-free.

**Errors:** a token that does not resolve, or whose meeting ≠ the path `:meetingId` (or a guest's stored org ≠ the claim) → **403 `INVALID_TOKEN`**; a bad body → **400 `VALIDATION_FAILED`**.

## `GET /session/{meetingId}/identity/status` — my current status (`@Public()`)

The calling subject's own current verification record — a self-read, **NOT audited**.

**Auth input:** the session token as `Authorization: Bearer <token>` OR `?sessionToken=<token>`.

**Response 200:** `IdentityVerificationDto` for the calling subject, or `null` if the subject has no record yet.

**Errors:** an unresolvable token / meeting mismatch → **403 `INVALID_TOKEN`**.

## `GET /orgs/{orgId}/meetings/{meetingId}/identity-verifications` — evidence list (`consent:read`)

The admin/auditor evidence read (US3). `@OrgScoped` + `@RequirePermission('consent:read')` (Owner / Admin / Auditor).

**Response 200** (`IdentityVerificationListDto`):

```jsonc
{
  "meetingId": "uuid",
  "verifications": [ /* IdentityVerificationDto, oldest first */ ]
}
```

PII-free DTO (status / method / verifiedAt only — no `subjectAccountId` / `subjectGuestId` / document fields).

**Errors:** a caller lacking `consent:read` → **403 `PERMISSION_DENIED`**; a foreign `:orgId` / `:meetingId` resolves to an empty `verifications` list (tenant isolation — the service reads via the raw client scoped by the guard-proven path `:orgId`).

## Rebound gate behavior (no new route)

### Media NO-ADMIT (`JOIN_IDENTITY_GATE_PORT`, consulted in `POST /session/{meetingId}/media/token`)

`MediaService.mintToken` consults the gate AFTER `requireConsent`:

- meeting carries NO `IDENTITY_CHECK` step → `ALLOWED` (FR-008; existing behavior unchanged);
- it does, and the subject has a standing `VERIFIED` record → `ALLOWED`;
- it does, and the subject is `PENDING` / `REJECTED` / has no record → `BLOCKED` → **403 `IDENTITY_REQUIRED`** + `identity_verification.join_denied` (target = the meeting), **no credential minted** (default-deny, FR-001/FR-007).

### Host required-step verdict (`IDENTITY_VERDICT_PORT`, consulted in `POST /session/{meetingId}/required-steps/IDENTITY_CHECK/satisfy`)

`RequiredStepsService.evaluateVerdict` consults the verdict for `IDENTITY_CHECK`:

- no subject VERIFIED → `BLOCKED` (source `IDENTITY_PENDING`) → satisfy refused **403 `REQUIRED_STEP_BYPASS_DENIED`**, the step stays `PENDING` (no silent skip, FR-003);
- at least one subject VERIFIED → `ALLOWED` (source `IDENTITY_VERIFIED`) → satisfy succeeds, step `SATISFIED` with `satisfactionSource: "IDENTITY_VERIFIED"`.

Both gates read the SAME `identity_verification` table (`hasVerified` per-subject for the media gate; `hasAnyVerified` for the host verdict), so the two enforcement seams AGREE.

## Authorization / behavior matrix (negative tests)

| Actor / state | verify / status | evidence list | media mint | host satisfy IDENTITY_CHECK |
| --- | --- | --- | --- | --- |
| Subject with valid 002 token, VERIFIED | ✅ (self) | — | ✅ 201 | — |
| Subject PENDING / REJECTED / no record | ✅ (self) | — | ❌ 403 `IDENTITY_REQUIRED` | — |
| Invalid / meeting-mismatched token | ❌ 403 `INVALID_TOKEN` | — | (404/403 at media) | — |
| Owner / Admin / Auditor (own org) | — | ✅ 200 | — | host: ✅ once a subject VERIFIED, else 403 |
| Caller without `consent:read` | — | ❌ 403 `PERMISSION_DENIED` | — | — |
| Cross-org `:orgId` / `:meetingId` | — | ✅ 200 empty list | — | — |
| Meeting with NO `IDENTITY_CHECK` step | — | — | ✅ 201 (FR-008) | n/a |
