# Quickstart: Users & Profiles

**Feature ID:** `010-users-profiles`

Demo the slice end-to-end against a running API. Prereqs: a seeded tenant + admin (006/008), a granted
`contact_details` consent purpose available (009).

## Run

```bash
# from repo root
pnpm install
pnpm --filter @repo/database db:push        # apply schema (UserProfile, Invitation)
pnpm --filter api build && pnpm --filter api start   # boots NestJS; serves /v1
```

Auth: log in as an org admin (008) and send the access token as `Authorization: Bearer <jwt>` and the
org context header `X-Org-Id: <tenant-uuid>` on every request below.

## Demo (invite → accept → profile → role → list)

1. **Invite a learner** (admin):
   ```
   POST /v1/invitations  { "email": "learner@demo.test", "role": "learner" }
   ```
   Returns a pending invitation with an `acceptToken`. Resending the same email returns the **same**
   pending invitation (no duplicate).

2. **Accept the invite** (public — no auth, the token authenticates):
   ```
   POST /v1/invitations/accept  { "token": "<acceptToken>", "password": "password1234", "displayName": "Lena" }
   ```
   Creates the member account + a default profile in the admin's org and marks the invitation accepted.
   Accepting again, or after expiry/revoke, returns a `409`.

3. **Edit the new member's profile** (as that member): saving a phone **without** `contact_details`
   consent is refused with a `403 consent_required` that names the missing purpose:
   ```
   PUT /v1/me/profile  { "displayName": "Lena R", "phone": "+91 90000 11111" }   # 403 until consent granted
   ```
   Grant `contact_details` consent (009), retry → the phone saves. Set preferences:
   ```
   PUT /v1/me/preferences  { "locale": "hi", "timezone": "Asia/Kolkata", "notifyEmail": false }
   ```

4. **Change the member's role / status** (admin):
   ```
   PATCH /v1/users/<accountId>/role    { "role": "instructor" }     # 204; rank-bounded
   PATCH /v1/users/<accountId>/status  { "active": false }          # 204; deactivate
   ```

5. **View the people list** (admin) — tenant-scoped, paged, searchable:
   ```
   GET /v1/users?q=lena&page=1&limit=20
   ```
   Only members of the admin's own organization appear.

## What to observe
- Cross-org isolation: an admin from another org sees `total: 0` and cannot read/change this member
  (404 not-found).
- Consent gate: the phone field is refused without `contact_details` and the missing purpose is named.
- No escalation: inviting/assigning a role above the admin's rank → `403`.
- Audit: invitation issued/accepted/revoked and role/status changes appear in the hash-chained audit
  trail (025) with no PII in the payload.
