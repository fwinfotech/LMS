# Contract: Account self-service (`/me`)

All endpoints **Authenticated** (Bearer access token); no org permission required — these are
the self-service carve-out every role (including Auditor) may use (FR-014, FR-017 "Manage own
profile, password, sessions, MFA"). Conventions: [README.md](./README.md).

---

## GET /me

**200** `{ "account": PublicAccount, "membership": { "organizationId": string, "organizationName": string, "role": OrgRole, "status": "ACTIVE" } | null }`

## PATCH /me

Correct profile data (FR-042). **Request** `{ "displayName": "New Name" }`

| Status | Code | When |
|---|---|---|
| 200 | `{ "account": PublicAccount }` | updated |
| 400 | `VALIDATION_FAILED` | length 1–80 |

**Audit**: profile correction recorded with old/new value.

## POST /me/password

Change password (knows current). **Request** `{ "currentPassword": "...", "newPassword": "..." }`

| Status | Code | When |
|---|---|---|
| 200 | `{ "changed": true }` | all **other** sessions revoked (FR-004/FR-005); holder notified |
| 400 | `PASSWORD_POLICY_VIOLATION` | FR-002 |
| 401 | `INVALID_CREDENTIALS` | wrong current password |

**Audit**: `account.password_changed`, `session.revoked` (bulk).

## POST /me/email-change

Begin verified email change (spec edge case). **Request** `{ "newEmail": "...", "currentPassword": "..." }`

| Status | Code | When |
|---|---|---|
| 202 | `{}` | verification link sent to the **new** address |
| 401 | `INVALID_CREDENTIALS` | wrong password |
| 409 | `EMAIL_ALREADY_REGISTERED` | new address in use |

## POST /me/email-change/confirm

**Request** `{ "token": "<raw>" }` → **200** `{ "account": PublicAccount }`;
409 `TOKEN_ALREADY_USED`/`TOKEN_EXPIRED`; 400 `INVALID_TOKEN`.
Pending invitations remain bound to the address they were sent to (spec edge case).
**Audit**: `account.email_change_requested`, `account.email_changed` (old/new value).

## Sessions (FR-005)

### GET /me/sessions
**200** `{ "items": [ { "id": string, "userAgent": string|null, "createdAt": string, "lastUsedAt": string, "current": boolean } ] }`
— never exposes token material (FR-043).

### DELETE /me/sessions/:sessionId
**204**; 404 `SESSION_NOT_FOUND` (incl. another account's session — indistinguishable).
**Audit**: `session.revoked` (`user_revoked`).

### DELETE /me/sessions
Revoke all **other** sessions. **204**. **Audit**: `session.revoked` (bulk).

## MFA (FR-027..FR-031)

### POST /me/mfa/enrollment
Provision TOTP secret (state → `PENDING`).

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "secret": "<base32>", "otpauthUri": "otpauth://totp/VideoMeet:owner@example.com?..." }` — **shown exactly once** | started/restarted while not enabled |
| 409 | `MFA_ALREADY_ENROLLED` | state is `ENABLED` (reset first) |

**Audit**: `mfa.enrollment_started`.

### POST /me/mfa/enrollment/confirm
**Request** `{ "code": "123456" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "recoveryCodes": ["ABCDE-FGHJK", ...10] }` — **shown exactly once**, stored hashed (FR-030) | valid code; state → `ENABLED` |
| 401 | `INVALID_MFA_CODE` | wrong code; enrollment stays `PENDING` |
| 409 | `MFA_NOT_ENROLLED` | no pending enrollment |

**Audit**: `mfa.enrolled`.

### POST /me/mfa/recovery-codes/regenerate
**Request** `{ "code": "123456" }` (current TOTP — re-auth per FR-030)

**200** `{ "recoveryCodes": [...10 new] }` — all prior codes invalidated;
401 `INVALID_MFA_CODE`; 409 `MFA_NOT_ENROLLED`.
**Audit**: `mfa.recovery_codes_regenerated`.

### DELETE /me/mfa
Voluntary disable — **only for roles where MFA is optional** (FR-031).
**Request** `{ "code": "123456" }`

| Status | Code | When |
|---|---|---|
| 204 | | disabled; secret + recovery codes purged |
| 401 | `INVALID_MFA_CODE` | |
| 409 | `MFA_REQUIRED_FOR_ROLE` | actor holds Owner/Admin in their org (FR-028) |

**Audit**: `mfa.reset` (self).

## Terms, export & erasure (FR-041/FR-042)

### GET /me/terms
**200** `{ "currentVersion": "2026-06-01", "accepted": [ { "termsVersion": string, "acceptedAt": string } ] }`

### POST /me/terms/accept
Re-collect when the version changes (Article VIII). **Request** `{ "termsVersion": "..." }` → **201**.
**Audit**: `terms.accepted` (append-only).

### GET /me/export
**200** — JSON export of profile, membership, invitation involvement, terms acceptances, and
session metadata. Never includes credentials/secrets/tokens (FR-043).
**Audit**: `account.exported`.

### POST /me/erasure
**Request** `{ "password": "..." }`

| Status | Code | When |
|---|---|---|
| 202 | `{ "erased": true }` | profile anonymized, credentials/MFA scrubbed, all sessions revoked; audit entries persist under pseudonymous reference (C7) |
| 401 | `INVALID_CREDENTIALS` | |
| 409 | `LAST_OWNER` | sole Owner must transfer ownership or close the org first (FR-009) |

**Audit**: `account.erased`.
