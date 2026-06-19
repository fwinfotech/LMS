# Quickstart: Courses Management

**Feature ID:** `011-courses-management`

Demo the draft→publish slice end-to-end: create a draft, get blocked by the required-content rule, add a
section, publish, and observe exactly one `CoursePublished` outbox event.

## Prerequisites
- Local Postgres + Redis running; `DATABASE_URL` (and `TEST_DATABASE_URL` for tests) set — see memory
  notes "Run full stack locally" and "Local Postgres DB tests".
- Migrations applied: `pnpm --filter @repo/database prisma migrate deploy`.
- API running: `pnpm --filter @lumen/api dev`. A worker draining the outbox dispatches `CoursePublished`.
- An authenticated instructor (feature 008) in a tenant (feature 006). Use that bearer token below.

## Walkthrough (HTTP)

```bash
TOKEN=...      # instructor bearer
API=http://localhost:3000/v1

# 1) Create a draft course (owner = caller; slug derived from title)
CID=$(curl -s -X POST $API/courses -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Intro to Lumen","description":"A short tour."}' | jq -r .id)

# 2) Attempt publish while incomplete -> 409, names the unmet requirement(s)
curl -s -X POST $API/courses/$CID/publish -H "Authorization: Bearer $TOKEN" | jq
#   => 409 invalid-state-transition, unmet includes "at_least_one_section"

# 3) Add a curriculum section (draft only)
curl -s -X PUT $API/courses/$CID/sections -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"sections":[{"title":"Getting started"}]}' | jq .sections

# 4) Publish -> 200, lifecycleState=published, exactly one CoursePublished emitted
curl -s -X POST $API/courses/$CID/publish -H "Authorization: Bearer $TOKEN" | jq '.lifecycleState'

# 5) Re-publish is idempotent (no second announcement); unpublish returns to draft
curl -s -X POST $API/courses/$CID/publish   -H "Authorization: Bearer $TOKEN" | jq '.lifecycleState'
curl -s -X POST $API/courses/$CID/unpublish -H "Authorization: Bearer $TOKEN" | jq '.lifecycleState'

# 6) List my courses, filter by state
curl -s "$API/courses?state=draft&page=1&limit=20" -H "Authorization: Bearer $TOKEN" | jq '.total'
```

Verify exactly one announcement (DB):
```sql
SELECT count(*) FROM outbox_event WHERE event_type = 'CoursePublished';  -- 1 per publication
```

## Run the tests
```bash
# Unit (domain) — no DB needed
pnpm --filter @lumen/api test src/modules/courses/courses.domain.test.ts

# Integration + invariant — needs TEST_DATABASE_URL
pnpm --filter @lumen/api test src/modules/courses/courses.integration.test.ts
pnpm test:invariants:gate   # includes course-publish.invariant.test.ts (no publish without content)
```

## Expected outcomes
- Incomplete publish is refused (409) with named unmet requirements (SC-002).
- A complete course publishes and emits exactly one `CoursePublished`, even on repeated/concurrent
  publish calls (SC-004, FR-013).
- A course is never visible or editable across organizations (SC-003); a non-owner cannot manage it
  (SC-006).

## Frontend
`apps/web` → `features/course.tsx` (course-builder/owner view) consumes these routes via
`@repo/api-client` + TanStack Query; the publish-blocked panel lists the unmet content requirements.
