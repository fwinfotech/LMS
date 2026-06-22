# Quickstart: Identity, Organizations & Access Control (001)

Validation guide — proves the feature end-to-end on a dev machine. Contracts:
[contracts/](./contracts/README.md) · Data model: [data-model.md](./data-model.md).

## Prerequisites

- Node ≥ 24, pnpm 11 (`corepack enable`), Docker (Postgres 17).
- Dev database container (port 5434):
  ```powershell
  docker start videomeet-pg  # or, first time:
  docker run -d --name videomeet-pg -p 5434:5432 -e POSTGRES_USER=videomeet -e POSTGRES_PASSWORD=videomeet -e POSTGRES_DB=videomeet postgres:17
  ```
- Env (`apps/api/.env`, see `.env.example` additions from this feature):
  `DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet`,
  `JWT_SECRET=<32+ random bytes, base64>`, `MFA_ENC_KEY=<32 bytes, base64>`,
  `EMAIL_TRANSPORT=dev` (DevMailbox — no live sends).

## Setup

```powershell
pnpm install
pnpm db:migrate:dev                  # applies the identity_orgs_access migration
pnpm --filter @repo/api start:dev    # API on :3000, Swagger UI at /docs
# separate terminals as needed:
pnpm --filter @repo/web dev          # self-service app
pnpm --filter @repo/admin dev        # org administration app
```

After any API change, regenerate the client before touching frontends (Article XI/XIX):

```powershell
pnpm --filter @repo/api-client generate
```

**Dev email**: `EMAIL_TRANSPORT=dev` captures messages in the DevMailbox adapter and logs a
`{ template, to }` metadata line at debug level. In dev only, the API exposes
`GET /dev/mailbox` (disabled outside `NODE_ENV=development`) so you can fetch the raw
verification/reset/invitation links the flows below need.

## Scenario walkthroughs (map to spec user stories)

### US1 — Sign up → create org → invite → accept

```powershell
# 1. Sign up the owner (terms accepted at sign-up)
curl -s -X POST localhost:3000/auth/signup -H "content-type: application/json" -d '{"email":"owner@clinic.test","displayName":"Dr. Rao","password":"correct horse battery staple","termsVersion":"2026-06-01"}'

# 2. Verify email (token from GET /dev/mailbox)
curl -s -X POST localhost:3000/auth/verify-email -H "content-type: application/json" -d '{"token":"<TOKEN>"}'

# 3. Sign in → capture accessToken
curl -s -X POST localhost:3000/auth/signin -H "content-type: application/json" -d '{"email":"owner@clinic.test","password":"correct horse battery staple"}'

# 4. Create the organization (actor becomes OWNER)
curl -s -X POST localhost:3000/orgs -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"name":"Serenity Therapy"}'
```

Expected: 201s throughout; step 4 before step 2 returns `403 EMAIL_NOT_VERIFIED`.

Inviting requires MFA first (FR-028 — see US4), then:

```powershell
curl -s -X POST localhost:3000/orgs/<ORG>/invitations -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"email":"therapist@clinic.test","role":"HOST"}'
```

Accept from a second account (sign up + verify `therapist@clinic.test`, then
`POST /invitations/<TOKEN>/accept`). Expected: 200 with a HOST membership; re-accepting →
`409 INVITATION_NOT_PENDING`; accepting from a third account → `403 INVITATION_EMAIL_MISMATCH`.

### US2 — RBAC default-deny

With the HOST's token: `PATCH /orgs/<ORG>` → `403 PERMISSION_DENIED`, and
`GET /orgs/<ORG>/audit/identity-events` (as Owner) shows the `access.denied` event.
With an AUDITOR member: every `POST/PATCH/DELETE` org route → 403; `GET` directory,
invitations, audit events → 200. Role change (`PATCH .../members/<M>/role`) takes effect on
the target's **next request** without re-login (FR-016). Demoting the only Owner →
`409 LAST_OWNER`.

### US3 — Guest join (no account)

```powershell
# Owner/Host issues a placeholder-meeting authorization
curl -s -X POST localhost:3000/orgs/<ORG>/guest-authorizations -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"meetingRef":"placeholder-1","expiresAt":"<NOW+2h ISO>"}'

# Guest identifies with display name only — no account, password, or email
curl -s -X POST localhost:3000/guest/identify -H "content-type: application/json" -d '{"joinToken":"<JOIN_TOKEN>","displayName":"Asha"}'

# Reconnect resolves to the SAME identity
curl -s -X POST localhost:3000/guest/resume -H "content-type: application/json" -d '{"guestToken":"<GUEST_TOKEN>"}'
```

Expected: same `guest.id` on resume; after `DELETE .../guest-authorizations/<ID>`, identify →
`403 GUEST_AUTHORIZATION_REVOKED` and no identity row is created. Or via UI:
`apps/web` → `/join/<JOIN_TOKEN>`.

### US4 — MFA enrollment & recovery codes

```powershell
curl -s -X POST localhost:3000/me/mfa/enrollment -H "authorization: Bearer <AT>"   # → secret + otpauth:// URI (scan in any authenticator, or oathtool --totp -b <SECRET>)
curl -s -X POST localhost:3000/me/mfa/enrollment/confirm -H "authorization: Bearer <AT>" -H "content-type: application/json" -d '{"code":"<6-DIGIT>"}'   # → 10 recovery codes, shown once
```

Expected: before enrollment, any privileged call (e.g. create invitation) →
`403 MFA_ENROLLMENT_REQUIRED`; after, sign-in returns `status:"mfa_required"` and
`POST /auth/mfa/challenge` completes it; a recovery code works exactly once.

### US5 — Domain restrictions

`POST /orgs/<ORG>/domains {"domain":"clinic.test"}` then invite `someone@gmail.test` →
`409 ORG_DOMAIN_RESTRICTED` (and an `invitation.rejected_domain` audit event);
`partner@CLINIC.TEST` → 201 (case-insensitive). A pre-restriction pending invite to an
out-of-domain address is refused at acceptance with the same code.

### US6 — Password policy, lockout, reset

- Sign-up with an 11-char or known-compromised password (e.g. `password12345`) →
  `400 PASSWORD_POLICY_VIOLATION` with the specific reason.
- 5 wrong passwords → `429 ACCOUNT_LOCKED` + `Retry-After`; lockout email in DevMailbox.
- `POST /auth/password/forgot` → link in DevMailbox → `POST /auth/password/reset` → other
  sessions die (`GET /me/sessions` from the old token → 401); second use of the link →
  `409 TOKEN_ALREADY_USED`; MFA still required at next sign-in.

### US7 — Access history

As Owner/Admin/Auditor:
`GET /orgs/<ORG>/audit/identity-events?targetAccountId=<THERAPIST>` returns the full
lifecycle (invite created → accepted → role changes → …) with actor/target/old/new/timestamp.
In `apps/admin`: Members → member → "Access history".

## Automated validation

```powershell
pnpm -r typecheck; pnpm -r lint; pnpm -r test; pnpm -r build   # all gates (Article XVIII)
pnpm --filter @repo/api test                                    # API suites incl.:
#   rbac matrix test      — every FR-017 role×capability cell (SC-003)
#   tenant isolation test — two orgs, all list/lookup surfaces (SC-004)
#   invitation lifecycle  — expiry/supersede/revoke/accept 409 paths
#   mfa + lockout         — enrollment gate, challenge, recovery codes
pnpm --filter @repo/web test; pnpm --filter @repo/admin test    # MSW-mocked UI tests (Article XX)
```

Integration tests use the dev Postgres (schema reset per run); external ports (email,
breach-list) run their in-process dev adapters — no network calls.

## Expected outcomes checklist

- [ ] Visitor → working org with one invited member < 5 min (SC-001/SC-002)
- [ ] Matrix test green: allowed cells succeed, denied cells 403 **and** audited (SC-003)
- [ ] Isolation suite green: zero cross-org reads incl. invitation email lookups (SC-004)
- [ ] Guest link → attributed identity, no account steps (SC-005)
- [ ] Un-enrolled Owner/Admin privileged calls 100% blocked; enrolled sign-ins require factor (SC-006)
- [ ] Every lifecycle event present in `/audit/identity-events` with old/new values (SC-007)
- [ ] Out-of-domain invites/acceptances 100% rejected (SC-009)
- [ ] Password reset completes fully self-service via the emailed link, < 10 min (SC-008)
- [ ] Auditor write-attempt suite: zero writes possible (SC-010)
