# Contract: Authentication

Conventions, envelope, and error catalog: [README.md](./README.md). All endpoints here are
**Public** unless noted. Account-enumeration rule: responses never reveal whether an email
is registered (`202` always for forgot/resend; `401 INVALID_CREDENTIALS` for any bad
email/password combination).

---

## POST /auth/signup — Public

Create an account (FR-001) and record terms acceptance (FR-041). Sends a verification email.

**Request**
```json
{ "email": "owner@example.com", "displayName": "Dr. A. Rao",
  "password": "correct horse battery staple", "termsVersion": "2026-06-01" }
```

**Responses**
| Status | Body / code | When |
|---|---|---|
| 201 | `{ "account": PublicAccount }` | created; verification email dispatched |
| 400 | `PASSWORD_POLICY_VIOLATION` (details.reason: `too_short` \| `too_long` \| `compromised`) | FR-002 |
| 400 | `VALIDATION_FAILED` | bad email/displayName/termsVersion |
| 409 | `EMAIL_ALREADY_REGISTERED` | email (case-insensitive) already in use |

**Audit**: `account.created`, `terms.accepted`.

## POST /auth/verify-email — Public

**Request** `{ "token": "<raw token from email link>" }`

| Status | Code | When |
|---|---|---|
| 200 | `{ "verified": true }` | token valid, single-use consumed |
| 400 | `INVALID_TOKEN` | unknown/garbled |
| 409 | `TOKEN_ALREADY_USED` | reuse (Article XII) |
| 409 | `TOKEN_EXPIRED` | past 24 h TTL |

**Audit**: `account.email_verified`.

## POST /auth/verify-email/resend — Public

**Request** `{ "email": "owner@example.com" }` → **202** `{}` always (no enumeration).
Issues a fresh token, superseding prior unused ones.

## POST /auth/signin — Public

Password step of sign-in (FR-003, FR-029).

**Request** `{ "email": "...", "password": "..." }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "status": "ok", ...TokenPair }` | no MFA enrolled — session created. Refresh token also set as `httpOnly; Secure; SameSite=Strict` cookie (path `/auth/refresh`) |
| 200 | `{ "status": "mfa_required", "mfaToken": "<5-min challenge JWT>" }` | MFA enrolled (FR-029) — **no session yet** |
| 401 | `INVALID_CREDENTIALS` | wrong email or password; increments failure counter |
| 429 | `ACCOUNT_LOCKED` + `Retry-After` | 5 consecutive failures → 15-min lock (FR-003) |

**Audit**: `account.signin_succeeded` / `account.signin_failed` / `account.locked_out`
(lockout also triggers email notice).

## POST /auth/mfa/challenge — Public (carries mfaToken)

Second factor: TOTP code or one unused recovery code (FR-029/FR-030).

**Request** `{ "mfaToken": "...", "code": "123456" }` or `{ "mfaToken": "...", "recoveryCode": "ABCDE-FGHJK" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "status": "ok", ...TokenPair }` | code valid (TOTP window ±1 step); recovery code consumed permanently |
| 401 | `INVALID_MFA_CODE` | wrong/expired code or already-used recovery code; counts toward the lockout counter |
| 401 | `INVALID_TOKEN` | mfaToken expired/invalid — restart sign-in |
| 429 | `ACCOUNT_LOCKED` + `Retry-After` | lockout reached during MFA step |

**Audit**: `mfa.challenge_succeeded` / `mfa.challenge_failed` / `mfa.recovery_code_used`.

## POST /auth/refresh — Public (carries refresh token)

Rotates the refresh token (research R7). Accepts the cookie or `{ "refreshToken": "..." }` body.

| Status | Body / code | When |
|---|---|---|
| 200 | `TokenPair` (new pair; old refresh token dead) | valid, unexpired, unrevoked session |
| 401 | `INVALID_REFRESH_TOKEN` | unknown/expired/revoked — **reuse of a rotated token revokes the entire session** (`session.reuse_detected` audited) |

## POST /auth/signout — Authenticated

Revokes the current session. **204**. Audit: `account.signed_out`, `session.revoked`.

## POST /auth/password/forgot — Public

**Request** `{ "email": "..." }` → **202** `{}` always. If the account exists, emails a
single-use 60-min reset link (FR-004). **Audit**: `account.password_reset_requested`.

## POST /auth/password/reset — Public

**Request** `{ "token": "<raw>", "newPassword": "..." }`

| Status | Code | When |
|---|---|---|
| 200 | `{ "reset": true }` | password set; **all sessions revoked**; MFA untouched (FR-004) |
| 400 | `PASSWORD_POLICY_VIOLATION` / `INVALID_TOKEN` | |
| 409 | `TOKEN_ALREADY_USED` / `TOKEN_EXPIRED` | single-use / 60-min TTL |

**Audit**: `account.password_reset_completed`, `session.revoked` (bulk). Holder notified by email.
