# Quickstart: Analytics & Reporting (feature 018)

How to exercise feature 018 locally. Prerequisites, setup, and runnable validation scenarios
mapped to the user stories + success criteria. Implementation details live in `data-model.md`,
`contracts/`, and (after `/speckit.tasks`) `tasks.md` — this is a run/validation guide.

## Prerequisites

- Node 24 LTS, pnpm 11, Docker (Postgres 17 dev DB `videomeet-pg` on `localhost:5434`).
- Repo bootstrapped: `pnpm install` at root.
- The dev DB reachable: `Test-NetConnection localhost -Port 5434` (PowerShell); if down,
  `docker start videomeet-pg`.
- `DATABASE_URL` set for DB-hitting work:
  `postgresql://videomeet:videomeet@localhost:5434/videomeet`.

## One-time setup

```powershell
# 1. Apply the additive analytics migration (creates AnalyticsDailyFact / AnalyticsRefreshRun /
#    AnalyticsExport; no existing table is altered).
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/database migrate:dev -- --name analytics

# 2. Regenerate the Prisma client (postinstall also does this).
pnpm --filter @repo/database generate

# 3. Emit OpenAPI + regenerate the typed client after the API endpoints exist.
pnpm --filter @repo/api openapi:emit
pnpm --filter @repo/api-client generate
```

Relevant env (all have safe defaults — `apps/api/.env.example`):

| Var | Default | Purpose |
|---|---|---|
| `ANALYTICS_REFRESH_SWEEP_ENABLED` | `true` | mount the `@Cron` refresh sweeper (tests set `false` and call `refreshDue()` directly) |
| `ANALYTICS_MIN_COHORT_SIZE` | `5` | small-cohort suppression threshold `k` (R5) |

## Run the API + admin SPA

```powershell
pnpm --filter @repo/api dev          # NestJS API on :3000 (OpenAPI at /docs)
pnpm --filter @repo/admin dev        # admin SPA (analytics dashboards)
```

## Validation scenarios

> The refresh is server-authoritative; in tests the sweep is invoked directly
> (`AnalyticsRefreshSweeper.refreshDue()`), never via an HTTP request, so refresh stays
> server-decided (FR-018). Seed representative activity via the existing 002/003/004/008/013/015
> flows (or the test helpers), then run a refresh, then read.

### US1 — org-wide usage (Admin)
1. Seed meetings in several rooms over several days, varying durations, some recordings, in org A.
2. Run a refresh; `GET /orgs/A/analytics/usage?preset=last30` as an Admin.
3. Expect: core metrics (meeting count, active users, session duration, recording usage,
   room-occupancy) for the range, `scope:"org"`, `asOf` within 900s, each value **reconciling**
   with the source records (e.g. `meeting.held` total == the held-occurrence count).
4. Change to `preset=last7` → metrics recompute for the new range (org-tz day buckets).
5. As a viewer in **org B** → `404` (tenant isolation). Confirm no payload field carries content.

### US2 — practitioner own-scope (Host)
1. As HOST H1, `GET /orgs/A/analytics/practitioner?preset=last30` → only H1's sessions/clients,
   `scope:"host:H1"`, vertical-emphasized own metric present.
2. As HOST H1, request `?hostAccountId=H2` (another host) → **403 ANALYTICS_SCOPE_DENIED**
   (denied at the data-access layer, recorded `analytics.action_denied`) — not merely hidden.
3. As HOST H1, request the **usage** endpoint → **403** (org-wide is not own-scope).
4. Reconcile H1's `attendance.present` total with H1's 013 attendance records.

### US3 — revenue (Owner, billing-gated)
1. As OWNER, `GET /orgs/A/analytics/revenue?preset=last90` → `revenue.perActiveSeat`,
   `seat.granted`, `seat.activeUsed`, `seat.utilizationRate`, aggregates only; reconciles with
   `Subscription`/`SeatGrant`/`Invoice`.
2. As HOST (no `billing:read`) → **403 PERMISSION_DENIED** (billing-gated negative).
3. Org B's revenue never visible to org A.

### US4 — date-range + audited export
1. As an Admin, `POST /orgs/A/analytics/export` `{reportKind:"USAGE", format:"csv", preset:"last30"}`
   → CSV of the same metrics the dashboard showed (content-free, suppression-applied).
2. Confirm an `analytics.exported` audit event exists in the 009 trail (actor, reportKind,
   scope, range, format, rowCount, correlationId) and an `AnalyticsExport` trail row.
3. As HOST, export `PRACTITIONER` → own-scope artifact only.
4. Empty range → a valid empty artifact (header-only CSV), `rowCount:0`, still audited.
5. A viewer cannot export another org's data (`404`).

### US5 — vertical report sets
1. Set org A's active vertical via its templates; `GET /orgs/A/analytics/vertical` →
   THERAPY → no-show + recurrence (therapy labels). Switch to `?vertical=EDUCATION` →
   attendance + certificate issuance over the **same** facts (set/labels change, data does not).
2. Reconcile `education.certificateIssuance` with the 013 `Certificate`s for the range.

### US6 — small-cohort suppression
1. Construct a metric over a single client (cohort `< k`) → the point is `{ suppressed: true }`
   with **no `value`** in the JSON (inspect the raw response — server-side, not UI-hidden).
2. A cohort `>= k` → the value is shown.
3. Export a suppressed report → the artifact carries the suppressed sentinel, never the value.
4. Confirm a parent total minus shown siblings cannot reconstruct a suppressed child
   (the complementary value is also suppressed — anti-differencing).

### US7 — refresh idempotency + freshness
1. Run `refreshDue()` twice over the same source data → identical fact rows (no double-count);
   the `@@unique` upsert key guarantees it.
2. A dashboard read returns `asOf` = the last `AnalyticsRefreshRun.finishedAt`, within 900s.
3. Reads hit `AnalyticsDailyFact` only (never the hot tables) — verify via query logs.
4. Skip a tick, then run the next → it reconciles buckets past the watermark (recovery).

## Quality gates (must be green)

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r build
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r --workspace-concurrency=1 test   # run package suites sequentially (jsdom + api/DB)
```

`@repo/api`, `@repo/admin`, `@repo/database`, `@repo/shared`, and `@repo/api-client` all build,
lint, typecheck, and test clean; analytics tests cover SC-001..SC-012 (reconciliation,
range/empty/DST, vertical sets, own-scope negative, billing-gating negative, content-free,
suppression below/at/above + payload-inspection + differencing, audited export, refresh
idempotency, tenant isolation across surfaces, accessibility/i18n).
