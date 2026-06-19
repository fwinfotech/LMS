# Contracts: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`
All routes are versioned under `/v1`. OpenAPI 3.1 is the source of truth; `@repo/api-client` is
regenerated from it. Typed error envelope: `{ code, message, correlationId, ... }`.

Tenant-scoped public POSTs require the `X-Org-Id` organization-context header → **422** if absent.

## Public auth flows (rate-limited)

| Method | Path | Rate | Body | Success | Typed errors |
|---|---|---|---|---|---|
| POST | `/auth/register` | 10/60s | `{ email, password }` | account created (pending) | 422 weak password / invalid email / missing org; 409 `EMAIL_TAKEN` |
| POST | `/auth/verify-email` | 20/60s | `{ token }` | `{ verified: true }` (200) | 401 `INVALID_TOKEN` (expired/used) |
| POST | `/auth/login` | 10/60s | `{ email, password }` | `{ accessToken, refreshToken }` (200) | 401 `INVALID_CREDENTIALS`; 403 `ACCOUNT_NOT_VERIFIED`; 429 `ACCOUNT_LOCKED`; 422 missing org |
| POST | `/auth/refresh` | 30/60s | `{ refreshToken }` | new token pair (200) | 401 `INVALID_TOKEN` (incl. reuse → family revoked) |
| POST | `/auth/logout` | — | `{ refreshToken }` | 204 | — (idempotent) |
| POST | `/auth/forgot-password` | 5/60s | `{ email }` | 202 (always; enumeration-safe) | 422 missing org |
| POST | `/auth/reset-password` | 5/60s | `{ token, newPassword }` | `{ reset: true }` (200) | 401 `INVALID_TOKEN`; 422 weak password |

## Authenticated session management (JWT access token required)

| Method | Path | Body | Success | Typed errors |
|---|---|---|---|---|
| GET | `/auth/sessions` | — | list of `{ id, device, ip, lastActiveAt, expiresAt, current }` | 401 unauthenticated |
| DELETE | `/auth/sessions/:id` | — | 204 | 401; 403 `FORBIDDEN` (not owner) |
| POST | `/auth/sessions/revoke-all` | — | 204 ("sign out everywhere") | 401 |

## Admin Access & Roles (JWT required; resource-scoped)

| Method | Path | Body | Success | Typed errors |
|---|---|---|---|---|
| PUT | `/admin/members/:accountId/role` | `{ role }` | 204; revokes target's sessions; `@Audit('auth.role_changed')` | 401; 403 `FORBIDDEN` (rank/tenant); 422 unknown role; 404 `ACCOUNT_NOT_FOUND` |

## Error-code → kind → status mapping
- `INVALID_CREDENTIALS`, `INVALID_TOKEN` → unauthorized → **401**
- `ACCOUNT_NOT_VERIFIED`, `FORBIDDEN` → forbidden → **403**
- `EMAIL_TAKEN` → conflict → **409**
- `ACCOUNT_LOCKED` → rate_limited → **429**
- `ACCOUNT_NOT_FOUND` → not_found → **404**
- validation / missing `X-Org-Id` → **422**

## Deferred routes (specified, not built)
`POST /auth/mfa/{enroll,verify,disable}`, `GET /admin/members/:id/role`, `POST /admin/impersonation`,
`DELETE /admin/impersonation/:id`.
