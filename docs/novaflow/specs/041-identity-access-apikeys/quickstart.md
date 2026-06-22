# Quickstart — Identity & Access (041)

An executable walkthrough of the trust spine: **register → sign-in → create an API key → invite →
accept**, asserting the `{ data, meta }` envelope and that **no secret ever reappears** (SC-005,
SC-006). Run against a local sync-server with a migrated database.

## Prerequisites

```bash
export PATH="/Applications/Postgres.app/Contents/Versions/latest/bin:$PATH"
export TEST_DATABASE_URL="postgresql://fwinfotech@localhost:5432/novaflow_test"
pnpm --filter @novaflow/database db:push        # applies 0004_auth
pnpm --filter @novaflow/sync-server build
```

The walkthrough is encoded as an integration suite that exercises the real HTTP boundary with the
dev-header path OFF (`buildApp({ pool, devHeaders: false })`):

- `apps/sync-server/src/auth-routes.integration.test.ts` — register → login → me → logout → 401.
- `apps/sync-server/src/api-keys-routes.integration.test.ts` — create (secret shown once) → scoped
  read passes / write 403 → revoke → 401; the secret never appears in list/get.
- `apps/sync-server/src/members-routes.integration.test.ts` — invite → accept mints exactly one
  membership; re-accept is a CONFLICT (single-use, email-bound).

```bash
pnpm exec vitest run --project integration --project invariants --no-file-parallelism \
  apps/sync-server/src/auth-routes.integration.test.ts \
  apps/sync-server/src/api-keys-routes.integration.test.ts \
  apps/sync-server/src/members-routes.integration.test.ts
```

## Manual walkthrough (curl)

Assume the server is up on `http://localhost:3100` and you created a workspace `WS` and made the
registered account a member of it.

```bash
# 1. Register — returns { data: { accountId, email }, meta: {} }
curl -s localhost:3100/v1/auth/register -d '{"email":"a@b.co","secret":"sup3rsecret"}' \
  -H 'content-type: application/json'

# 2. Sign in — returns { data: { token, accountId, email, expires }, meta: {} }
TOKEN=$(curl -s localhost:3100/v1/auth/login -d '{"email":"a@b.co","secret":"sup3rsecret"}' \
  -H 'content-type: application/json' | jq -r .data.token)

# 3. Who am I — role comes from workspace_members, NOT a header
curl -s localhost:3100/v1/auth/me -H "authorization: Bearer $TOKEN" -H "x-workspace-id: $WS"

# 4. Create an API key (admin only). The plaintext `secret` is shown ONCE here and never again.
curl -s localhost:3100/v1/workspaces/$WS/api-keys -H "authorization: Bearer $TOKEN" \
  -H "x-workspace-id: $WS" -H 'content-type: application/json' \
  -d '{"name":"ci","role":"member","scopes":["node:read"]}'
#    → list/get NEVER include `secret` again (SC-005).

# 5. Invite by email, then accept (single-use, email-bound)
INV=$(curl -s localhost:3100/v1/workspaces/$WS/invites -H "authorization: Bearer $TOKEN" \
  -H "x-workspace-id: $WS" -H 'content-type: application/json' \
  -d '{"email":"new@b.co","role":"member"}' | jq -r .data.token)
curl -s localhost:3100/v1/invites/$INV/accept -H 'content-type: application/json' \
  -d '{"email":"new@b.co"}'
#    → exactly one membership; a second accept is { error: { code: "CONFLICT" }, meta: {} }.
```

## Invariants proven

| Invariant | Where |
|-----------|-------|
| INV-NO-ESCALATION | `packages/auth/src/api-keys.invariant.test.ts`, `packages/permissions/src/authz.invariant.test.ts`, `apps/sync-server/src/principal-resolution.invariant.test.ts` |
| INV-HEADER-NO-PRINCIPAL | `apps/sync-server/src/principal-resolution.invariant.test.ts` |
| INV-TENANT-UNDER-CREDENTIAL | `apps/sync-server/src/api-tenant-scope.invariant.test.ts` |
| INV-LAST-OWNER | `apps/sync-server/src/members-routes.integration.test.ts`, `packages/permissions/src/authz.invariant.test.ts` |
| INV-SINGLE-USE-INVITE | `packages/auth/src/invitations.invariant.test.ts`, `apps/sync-server/src/members-routes.integration.test.ts` |
| INV-REFRESH-ONCE | `packages/api-client/src/auth.invariant.test.ts` |
