# Quickstart: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`

Demonstrates the auth/identity/authz slice end-to-end over HTTP. Requires a running Postgres (see
[[local-postgres-db-tests]]) and a seeded organization id for `X-Org-Id`.

## Run

```bash
# from repo root
pnpm --filter @repo/database db:push        # ensure Account/Session/VerificationChallenge exist
pnpm --filter @lumen/api build              # tsc -> dist (NestJS needs decorator metadata)
pnpm --filter @lumen/api start              # node dist/main.js  -> "Nest application successfully started"
```

Run the tests for this slice:

```bash
pnpm --filter @lumen/api test    # 13 domain unit + 8 integration + 3 invariant
pnpm test:invariants:gate        # tenant isolation + deny-without-authorized-role + reuse/revocation
```

## Demo flow (HTTP)

Set `ORG` to a seeded organization id and send it as `X-Org-Id` on the public tenant-scoped POSTs.

1. **Register** → account is `pending`:
   `POST /v1/auth/register` `{ "email": "alex@demo.test", "password": "passw0rd-12" }` (header `X-Org-Id: $ORG`)
2. **Verify email** with the returned dev token → account becomes `active`:
   `POST /v1/auth/verify-email` `{ "token": "<token>" }`
3. **Login** → `{ accessToken, refreshToken }`:
   `POST /v1/auth/login` `{ "email": "alex@demo.test", "password": "passw0rd-12" }` (`X-Org-Id: $ORG`)
4. **Refresh** → new pair; then **replay the OLD refresh token** → `401 INVALID_TOKEN` and the whole
   token family is revoked (reuse-detection):
   `POST /v1/auth/refresh` `{ "refreshToken": "<old>" }`
5. **Open a second session** (login again on a different "device"), then **sign out everywhere**:
   `POST /v1/auth/sessions/revoke-all` (Bearer access token) → all the account's sessions stop working.
6. **Reset password** → old password fails, all sessions end:
   `POST /v1/auth/forgot-password` `{ "email": "alex@demo.test" }` (always 202) →
   `POST /v1/auth/reset-password` `{ "token": "<reset>", "newPassword": "newpassw0rd-1" }`
7. **As an admin, change a member's role** → their sessions end and ownership-scoped access is enforced:
   `PUT /v1/admin/members/:accountId/role` `{ "role": "instructor" }` (Bearer admin token) →
   an instructor managing a course they do **not** own gets `403 FORBIDDEN`; their own course succeeds.

## Gating you can observe
- Protected action on an unverified account → `403 ACCOUNT_NOT_VERIFIED`.
- 5 wrong passwords → `429 ACCOUNT_LOCKED` for 60 s.
- Public POST without `X-Org-Id` → `422`.
- Cross-tenant account access → not found / refused (no leak).
