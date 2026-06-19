# Quickstart: Analytics & Reporting

**Feature ID:** `027-analytics-reporting`

> Demo the slice end-to-end: seed an org with activity, read the four analytics endpoints as an admin
> and an instructor, and download the completion CSV. Reads run on the read replica (falls back to the
> primary when no replica is configured), off the transactional path.

## Prerequisites
- Local Postgres with the schema migrated (`@repo/database`); `DATABASE_URL` set (and optionally a
  replica URL — unset is fine, reads fall back to the primary).
- API running: `pnpm --filter @repo/api dev` (or the root dev task).
- A valid JWT for an org admin and one for an instructor (see feature 008 auth).

## 1. Seed activity (or run the integration test fixtures)
The integration test seeds the canonical shape: two courses owned by two different instructors, three
enrollments, one lesson completion, and a few accounts — giving Course A 1/2 completion and Course B
0/1. To explore manually, create: a `course` (owner = instructor A), a `curriculum_section`, a
`lesson`, `enrollment` rows, and one `lesson_completion`.

## 2. Read the overview as an admin
```bash
TOKEN=<admin-jwt>
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/v1/analytics/enrollment-trends?days=30"
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/v1/analytics/completion"
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/v1/analytics/role-distribution"
```
Expect: a per-day enrollment trend, per-course `{enrolled, completed, completionRate}` rows for the
whole org, and a role → count map.

## 3. Read as an instructor (owner-scoped)
```bash
TOKEN=<instructor-A-jwt>
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:3000/v1/analytics/completion"
```
Expect: only Course A (owned by instructor A); Course B (instructor B's) is excluded. Calling
`/role-distribution` or `/platform-health` as an instructor returns **403**.

## 4. Export the completion report
```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/v1/analytics/completion.csv" -o completion.csv
```
Expect a `text/csv` file with header `courseId,title,enrolled,completed,completionRate` whose rows match
`/v1/analytics/completion` for the same caller/scope.

## 5. Platform health (platform administrator only)
```bash
TOKEN=<super-admin-jwt>
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:3000/v1/analytics/platform-health"
```
Expect `{ outbox_pending, outbox_failed, outbox_dead, messages_processed }`. An org admin gets **403**.

## 6. Run the tests
```bash
pnpm --filter @repo/api test src/modules/analytics
# unit (CSV), integration (aggregations, needs a test DB), invariants (owner/tenant/role gates)
```
Integration/invariant tests skip automatically when no test DB is configured (`hasTestDb`).
