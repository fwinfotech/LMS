# Contracts: Gamification REST routes

**Feature ID:** `024-gamification`
**Base:** `/v1` · OpenAPI 3.1 (`@ApiTags('gamification')`) · regenerate `@repo/api-client` on change.

All routes require a valid JWT (`JwtAuthGuard`). Scope is derived from the authenticated principal
(`accountId` = learner, `tenantId` = organization) — never from client-supplied identity. Both routes
are reads; there are no non-idempotent writes in this slice (no `Idempotency-Key` needed).

## GET /v1/gamification/me

My recognition summary, scoped to my organization and identity.

- **Auth:** authenticated learner (any role); reads only own awards.
- **Response 200:**
  ```json
  { "points": 110, "badges": ["course_complete"], "awards": 2 }
  ```
  - `points` — sum of points across my awards in this org.
  - `badges` — distinct non-null badge labels I hold.
  - `awards` — count of my awards.
- **Errors:**
  - `401` unauthenticated (no/invalid token).

## GET /v1/gamification/leaderboard

Org-scoped standings ranked by total points (top 20).

- **Auth:** authenticated member; ranking is limited to the caller's organization.
- **Response 200:**
  ```json
  [ { "rank": 1, "learnerId": "…", "points": 110 }, { "rank": 2, "learnerId": "…", "points": 10 } ]
  ```
  - Ordered by total points descending; `rank` is 1-based; capped at 20 entries.
  - Contains only participants from the caller's `tenantId` (Art. IV) — 0 cross-org entries.
- **Errors:**
  - `401` unauthenticated.

## Notes / typed-error coverage

- No `403`/`409`/`422` paths in this slice: both endpoints are reads scoped by the principal, with no
  state transitions or request-body validation.
- The points/badge **award** path is not an HTTP route — it is the exported `GamificationService.award`
  use case, intended to be driven by a worker outbox subscriber over milestone events (Art. XIV).
  Idempotency there is enforced by the DB unique key (P2002 swallowed), not by an HTTP `Idempotency-Key`.

## Deferred routes (specified, not built)

`GET /v1/gamification/badges` (paginated collection), `GET /v1/gamification/badge-definitions`
(catalog), `PUT /v1/gamification/standings-preference` (opt out/in), and admin
`PUT /v1/gamification/settings` (enable/disable standings per org) were in the plan but are not shipped.
The leaderboard is currently always available and includes all org participants (no opt-out filter).
