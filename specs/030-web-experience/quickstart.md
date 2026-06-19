# Quickstart: Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience`

Run and demo the as-built web slice end-to-end. This feature is `apps/web` only; it reads the existing
`/v1` API, so the API + a seeded demo tenant must be running.

## Prerequisites

- Node.js 24 LTS, pnpm, and a local Postgres with the Lumen schema + seed applied (see
  [[run-full-stack-locally]] and [[local-postgres-db-tests]]).
- `apps/api` running and serving `/v1` (health at `GET /v1/health`).
- A seeded demo tenant with an enrolled learner (one in-progress course) and an instructor account.

## Run

```bash
# from the repo root
pnpm install
pnpm --filter @repo/api-client build      # ensure the generated client is current (contract target)

# terminal 1 — API
pnpm --filter api dev                      # serves /v1

# terminal 2 — web SPA
pnpm --filter web dev                      # Vite dev server; /v1 is proxied to the API
```

Open the printed Vite URL. `VITE_API_URL` may be set to point at a non-proxied API; by default the Vite
dev proxy forwards `/v1`.

Demo credentials (local seed): learner `learner@demo.test` / `password1234`, org = the demo tenant UUID.

## Demo flow (learner)

1. **Sign in** — enter org + email + password on the login screen.
2. **Home** — see the continue-learning hero, the my-courses grid with per-course progress, the
   upcoming-deadlines area, and the stat tiles. With no enrollments you get the friendly empty state.
3. **Resume in one action** — click "Resume lesson" on the hero to land in the most recent course (SC-001).
4. **Complete a lesson** — in the course view, mark a lesson complete; progress updates. Return to home and
   see it reflected within seconds (SC-009, via `['progress']` invalidation).
5. **Catalog** — open Catalog, search by a term, and enroll in a published course; the course appears among
   your courses. A repeat enroll produces no duplicate (SC-008).
6. **Theme** — toggle light/dark; the choice is remembered on the next visit (SC-007). With
   `prefers-reduced-motion` set, non-essential animation is suppressed.

## Demo flow (instructor / staff)

1. Sign in as the instructor. The navigation now also shows the **Teach** destination that a learner is not
   offered (role-aware nav, SC-002/SC-004).

## Tests

```bash
pnpm --filter web test        # Vitest: api transport (401→refresh→retry) + decodeClaims unit tests
pnpm --filter web typecheck   # strict TS, no any
pnpm --filter web build       # vite build
```

Playwright + axe e2e across both journeys (keyboard-only, focus, contrast, no out-of-tenant/out-of-role
data) is a documented follow-up and is not yet wired.
