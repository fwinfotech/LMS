# Quickstart: Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations`

Run and demo the slice end-to-end: two isolated organizations, departments per org, a denied
cross-tenant read, tenant-scoped branding, and the no-cross-tenant invariant.

## Prerequisites
- Local Postgres (see memory `local-postgres-db-tests`); `TEST_DATABASE_URL` exported for DB tests.
- From repo root: `pnpm install`.

## Run the tests (no server needed)
```bash
# Domain unit (Handle VO, aggregate events, status transitions)
pnpm --filter @repo/api test apps/api/src/modules/tenants/domain/tenant.test.ts

# Integration (handle uniqueness, outbox event, department non-empty-delete, policy catalog)
pnpm --filter @repo/api test apps/api/src/modules/tenants/tenancy.integration.test.ts

# Safety invariant — no cross-organization read/write (Art. IV)
pnpm test:invariants:gate
```

## Run the API and exercise the slice over HTTP
```bash
# Build runnable packages (CJS dist) + boot the API
pnpm --filter @repo/api build
node apps/api/dist/main.js     # "Nest application successfully started"
```

```bash
# 1) Create two organizations (platform-admin)
curl -sX POST localhost:3000/v1/organizations \
  -H 'content-type: application/json' \
  -d '{"handle":"org-a","name":"Org A"}'
curl -sX POST localhost:3000/v1/organizations \
  -H 'content-type: application/json' \
  -d '{"handle":"org-b","name":"Org B"}'

# 2) Handle uniqueness — re-claiming "org-a" is rejected (409 HANDLE_TAKEN), prior handle intact
curl -sX POST localhost:3000/v1/organizations \
  -H 'content-type: application/json' -d '{"handle":"org-a","name":"Dup"}'

# 3) Create a department in each org (use each org's id from step 1)
curl -sX POST localhost:3000/v1/organizations/<ORG_A_ID>/departments \
  -H 'content-type: application/json' -d '{"name":"A-Dept"}'
curl -sX POST localhost:3000/v1/organizations/<ORG_B_ID>/departments \
  -H 'content-type: application/json' -d '{"name":"B-Dept"}'

# 4) Tenant isolation — A's department list shows only A's department (never B's)
curl -s localhost:3000/v1/organizations/<ORG_A_ID>/departments

# 5) Branding scoped to one org — updating A's branding never affects B
curl -sX PATCH localhost:3000/v1/organizations/<ORG_A_ID>/branding \
  -H 'content-type: application/json' \
  -d '{"primary":"#0055FF","accent":"#FFAA00","logoUrl":"https://cdn/org-a.png"}'
curl -s localhost:3000/v1/organizations/<ORG_B_ID>   # branding unchanged

# 6) Policies — set within catalog bounds (ok), then out of bounds (422 POLICY_OUT_OF_BOUNDS)
curl -sX PUT localhost:3000/v1/organizations/<ORG_A_ID>/policies/selfSignupAllowed \
  -H 'content-type: application/json' -d '{"value":"true"}'
curl -sX PUT localhost:3000/v1/organizations/<ORG_A_ID>/policies/selfSignupAllowed \
  -H 'content-type: application/json' -d '{"value":"maybe"}'   # rejected; prior value retained

# 7) Non-empty department delete is blocked (409 DEPARTMENT_NOT_EMPTY) when child sub-units exist
# 8) Suspend / archive (archived is terminal → re-transition out is 409)
curl -sX POST localhost:3000/v1/organizations/<ORG_A_ID>/suspend
curl -sX POST localhost:3000/v1/organizations/<ORG_A_ID>/archive
```

## Admin UI
`apps/admin` exposes an Organizations list page (`apps/admin/src/organizations.tsx`) over the authed
API transport. Full profile/branding/department/policy admin UX lands in feature 031.

## What you've proven
- SC-001/SC-004: zero cross-organization read/write (invariant test + step 4).
- SC-003: re-claiming a handle is rejected, prior handle preserved (step 2).
- SC-007: branding is scoped to one organization (step 5).
- FR-006/FR-007/FR-010: non-empty-delete guard, policy bounds, suspend/archive lifecycle (steps 6–8).
