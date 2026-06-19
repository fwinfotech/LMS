# Quickstart: Catalog Search

**Feature ID:** `014-catalog-search`

Run and demo the learner catalogue search slice end-to-end. Assumes the monorepo bootstrap (000–005) and
features 006/008/011 are in place, and a local Postgres is configured for `@repo/database`.

## 1. Run the tests (fastest proof)
```bash
# from repo root — local Postgres required (skipIf(!hasTestDb) otherwise)
pnpm --filter @app/api test catalog            # integration + invariant
# or the whole gate
pnpm turbo run typecheck lint build && pnpm test:invariants:gate
```
Expect: `catalog.integration.test.ts` (only published listed, keyword filter, tenant isolation) and
`catalog-visibility.invariant.test.ts` (drafts never listed, no cross-organization leakage) pass.

## 2. Demo over HTTP
Start the API (boots via tsc+node — see build-progress memory):
```bash
pnpm --filter @app/api build && pnpm --filter @app/api start
```

Then, as an authenticated learner/instructor in tenant `T` (use the 008 register → verify → login flow to
get an access token; send `Authorization: Bearer <token>`):

1. **Publish a course (011).** Create a course, add a section, publish it
   (`POST /v1/courses`, `POST /v1/courses/:id/sections`, `POST /v1/courses/:id/publish`).
2. **Search the catalogue.**
   ```bash
   curl -H "Authorization: Bearer $TOKEN" \
     "http://localhost:3000/v1/catalog/courses?q=algebra&page=1&limit=20"
   ```
   Returns `{ items: [...published matches...], total, page, limit }`, ordered by publish recency.
3. **Confirm visibility.** A still-draft course never appears in results; a course in a different tenant
   never appears for this learner (the response is tenant-scoped to the token's organization).

## 3. What this slice proves
- Published-only, tenant-scoped, paginated, keyword-filtered discovery of courses behind `SearchPort`.
- Because the default adapter reads live course state, a publish/unpublish/edit is reflected immediately
  and search never fails because indexing is "behind" (FR-009 holds trivially).

## Follow-ups not shown here (vision, inferred)
Async outbox-driven indexing into a dedicated search engine, `GET /v1/search` + `/suggest`, admin
cross-type search (courses/lessons/people/orgs), fuzzy/typo + per-language ranking, people-search consent
gate, and per-person rate limiting. The learner catalogue search UI lands in apps/web with 030/035.
