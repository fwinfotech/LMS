# Implementation Plan: Analytics & Reporting — Derived Usage Read-Models, Vertical Reports & Audited Export

**Branch**: `018-analytics` | **Date**: 2026-06-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/018-analytics/spec.md`

## Summary

Build the **understanding layer**: derived, role-/tenant-scoped, date-range-filterable usage &
outcome analytics computed entirely from **signals that already exist** (attendance 013,
audit/timeline 009, meetings/occurrences 002, lobby arrivals 003, media telemetry 004,
recordings 008, certificates 013, consent 012, retention/compliance 014, billing/seats 015) —
so every metric **reconciles** with its source records by construction. The substrate is a
pre-computed **Postgres read-model** (`AnalyticsDailyFact`) refreshed on a **server-authoritative,
idempotent `@Cron` schedule** with a bounded 15-minute freshness window — reports read the
derived facts, never the hot operational tables. On top: the core metric set (US1), the
practitioner own-scope productivity report (US2), the billing-gated revenue-per-active-seat
report (US3), the read-only compliance summary (FR-009), the vertical report sets (US5), and an
**audited export** (US4) — all with **small-cohort suppression** (US6) and **no participant
content, ever**. Frontend: admin + practitioner dashboards (recharts) with date-range filters,
vertical-aware report sets, export, accessible data-table alternatives, and i18n, over the
generated `@repo/api-client` only with MSW contract mocks.

Technical approach (from [research.md](./research.md)): a new **`AnalyticsModule`** (a 009/013
**sibling**, the `AdminModule` composition pattern) reusing the live 009 `AuditRecorder`, the
001 RBAC stack (`@OrgScoped` + `@RequirePermission` + `TenantPrismaService`), and the standing
`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweeper pattern. No source seam is reshaped; every
dependency is lower-numbered and already built (pure read-only consumer).

## Technical Context

**Language/Version**: TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS. Backend ESM (`module: NodeNext`).

**Primary Dependencies**: NestJS 11, `@nestjs/swagger` (OpenAPI 3.1), `@nestjs/schedule` (the
refresh `@Cron`), Prisma 7.8 + `@prisma/adapter-pg`, `class-validator`/`class-transformer` +
Zod (boundary validation), Pino (`nestjs-pino`). Frontend: React 19 + Vite, React Router v7,
TanStack Query v5, react-i18next, MSW + `openapi-msw`, **`recharts`** (new — charting, R9).
Tests: Vitest 4 (+ unplugin-swc for Nest DI), `@testing-library/react` (admin).

**Storage**: PostgreSQL 17 (AWS Mumbai in prod; Docker `localhost:5434` in dev). Three new
additive Prisma models — `AnalyticsDailyFact` (the derived read-model), `AnalyticsRefreshRun`
(the refresh ledger / "as of" source), `AnalyticsExport` (the audit-of-export trail). No
existing model/column rewritten; migration `20260612120000_analytics`.

**Testing**: Vitest 4. API: DB-integration specs in `apps/api/test/` (the 013/014 convention)
+ unit specs beside sources. Admin: `@testing-library/react` component tests with MSW
contract mocks. Shared: `rbac.test.ts` matrix extension for `analytics:read`. Refresh tested by
invoking `refreshDue()` directly (server-decided; no HTTP-driven refresh).

**Target Platform**: Linux server (API container in-region) + modern-browser SPA (admin).

**Project Type**: Web application (monorepo: NestJS API + React admin SPA + shared packages).

**Performance Goals**: Dashboards read pre-computed facts (indexed `(organizationId, scopeKey,
metricKey, bucketDate)`) so a report is a bounded indexed scan, not a hot-table aggregation
(FR-005). Refresh cadence 10 min; freshness window 15 min (R2). Refresh claims changed buckets
incrementally with `FOR UPDATE SKIP LOCKED` in bounded batches (no full-table recompute per
tick).

**Constraints**: In-region residency (Article IV) — derived data stays in the operational
store; **no external warehouse/BI/ETL**. Content-free at the data-access layer (no content
column exists). Server-authoritative idempotent refresh (Article X). Small-cohort suppression
server-side (`k=5`, env-overridable). Default-deny role/scope at the data-access layer
(Article VI). Strict TS, no `any`; runtime-validated boundaries (Article XVII).

**Scale/Scope**: Per-org daily facts across ~12 core + ~6 vertical metricKeys × dimensions ×
day buckets; org counts modest (specialist SaaS). 6 API endpoints (5 reads + 1 export) + 1
refresh sweeper; admin dashboard pages (usage / practitioner / revenue / vertical / compliance)
+ shared chart-with-table components + en/hi locale keys.

## Constitution Check

*GATE: evaluated before Phase 0 and re-affirmed after Phase 1 design. All articles PASS; no
exceptions required (Complexity Tracking empty).*

| Article | Status | How this plan complies |
|---|---|---|
| I — Security by Default | PASS | Analytics is read-only; the only mutation (export) is RBAC-gated, scope-checked, and audited. No insecure default; cross-scope/cross-org access is default-denied and logged. |
| II — Niche-Aware UX | PASS | Vertical report sets (therapy/legal/education/fitness) over a shared model with vertical labels/emphasis (FR-007, R8); MVP = tele-therapy. |
| III — Low-Friction Joining | PASS (n/a) | No participant-join surface; analytics is a staff/owner read surface. |
| IV — Compliance Posture First | PASS | DPDP-first: small-cohort suppression is first-class (FR-011..FR-014); in-region derived read-models (no external warehouse); data minimization (metrics only, artifact bytes not persisted). |
| V — Workflow Over Bloat | PASS | Helps a specialist prove compliance & understand usage; complements (does not duplicate) 014's posture dashboard / 015 billing (C5). |
| VI — Least Privilege & SoD | PASS | Reuses the fixed six-role matrix; adds one read permission `analytics:read`; revenue gated by existing `billing:read`; HOST own-scope at the data-access layer; Auditor read-only; ambiguous scope → deny+log (R4/FR-021..FR-023). |
| VII — Multi-Tenant Isolation | PASS | Every owned model `organizationId`-scoped; reads via `TenantPrismaService`; foreign org → 404; isolation tested on every surface (FR-021/SC-010). |
| VIII — Privacy & Consent First-Class | PASS (n/a write) | Records no new processing; consent currency is **reported** read-only (compliance summary), not collected. |
| IX — Data Minimization & Retention | PASS | Metrics only, **no content column**; export artifact returned inline, not stored; only a minimal trail row persisted; derived data favors shortest retention. |
| X — Server-Authoritative Scheduling | PASS | Refresh is a server-decided idempotent `@Cron` sweeper, bucketed by due-time, `SKIP LOCKED` claim, guarded upsert, heartbeat (missed-tick = P0 hook); never client-driven (FR-018..FR-020, R2). |
| XI — Contract-First API | PASS | Endpoints declared via `@nestjs/swagger` → OpenAPI 3.1 → generated `@repo/api-client`; no hand-written types. |
| XII — Idempotency & Safe Retries | PASS | Reads idempotent; refresh idempotent by upsert key; invalid range → explicit **409 INVALID_DATE_RANGE** (never coerced). |
| XIII — Observability | PASS | Correlation id on every request → logs + (export) audit event + trail row; structured Pino; no `console.log`. |
| XIV — Tamper-Evident Audit | PASS | Every export emits `analytics.exported` through the existing 009 `AuditRecorder` (hash-chained, append-only); no parallel store; no unaudited export path (FR-016/SC-008). |
| XV — Tests Are Mandatory | PASS | SC-001..SC-012 each mapped to tests incl. negatives (own-scope bypass, billing-gating, suppression below/at/above + payload-inspection + differencing, tenant isolation, audited-export completeness). |
| XVI — Reproducible Migrations | PASS | Additive versioned migration; schema is the source of truth; no non-declarative SQL needed (plain tables, not a materialized view — R1). |
| XVII — Type Safety & Boundary Validation | PASS | Strict TS no-`any`; date-range/query DTOs class-validated (whitelist+forbidNonWhitelisted); Zod where external. |
| XVIII — Quality Gates | PASS | `pnpm -r typecheck && lint && build` + sequential `test` all green before stage success. |
| XIX — Generated Clients Only | PASS | Admin consumes `@repo/api-client` only; no bespoke fetch. |
| XX — Frontend Testing & Contract Mocks | PASS | Component tests; MSW handlers generated from the OpenAPI contract via `openapi-msw`; frontend may start against mocks. |
| Cross-cutting — Accessibility / i18n / Default-deny | PASS | Every chart paired with an equivalent data `<table>`, status not color-only, keyboard-navigable filters (WCAG 2.2 AA); en+hi localized numbers/dates; ambiguity → deny+log. |

**Initial gate: PASS.** **Post-design re-check (after Phase 1): PASS** — the data-model
(three additive org-scoped models, no content column, idempotent upsert key, "as of" ledger)
and contracts (403/404/409 semantics, suppression sentinel, audited export) introduce no new
violation; Complexity Tracking remains empty.

## Project Structure

### Documentation (this feature)

```text
specs/018-analytics/
├── plan.md              # This file
├── research.md          # Phase 0 — R1..R11 decisions
├── data-model.md        # Phase 1 — Prisma model additions + RBAC/audit catalog additions
├── quickstart.md        # Phase 1 — local validation guide
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md
│   ├── usage.md
│   ├── practitioner.md
│   ├── revenue.md
│   ├── vertical.md
│   ├── compliance-summary.md
│   ├── export.md
│   └── errors.md
├── checklists/requirements.md   # (existing)
└── tasks.md             # Phase 2 — created by /speckit.tasks (NOT here)
```

### Source Code (repository root)

```text
apps/api/src/analytics/                      # NEW — AnalyticsModule (009/013 sibling, AdminModule pattern)
├── analytics.module.ts                      #   imports AuthModule, RbacModule, AuditModule; PRISMA + TenantPrismaService
├── analytics-refresh.sweeper.ts             #   @Cron refresh (server-authoritative, idempotent, SKIP LOCKED, refreshDue())
├── analytics-fact.writer.ts                 #   per-(org,metric,day,dim,scope) upsert (idempotency key)
├── metric-definitions.ts                    #   R3 metricKey → source query map (counts/rates over existing models)
├── suppression.ts                           #   pure applySuppression() (k threshold, default-deny, anti-differencing)
├── vertical-report-set.registry.ts          #   R8 vertical → ordered metricKeys + i18n label keys (code map)
├── org-vertical.resolver.ts                 #   active vertical from MeetingTemplate.vertical (default THERAPY)
├── analytics.service.ts                     #   read: range → facts → DTO (scope-filtered, suppression-applied, asOf)
├── analytics-export.service.ts              #   audited CSV/PDF export (AnalyticsExport row + analytics.exported via 009)
├── analytics-csv.ts                         #   pure metric-rows serializer
├── analytics-pdf.ts                         #   reuse the 013 dependency-free PDF renderer for the report layout
├── analytics-events.ts                      #   typed analytics.exported / analytics.action_denied constructors (009 recorder)
├── usage.controller.ts                      #   GET /orgs/:orgId/analytics/usage
├── practitioner.controller.ts               #   GET .../practitioner   (own-scope)
├── revenue.controller.ts                    #   GET .../revenue        (billing:read gated)
├── vertical.controller.ts                   #   GET .../vertical
├── compliance-summary.controller.ts         #   GET .../compliance-summary
├── export.controller.ts                     #   POST .../export
└── dto/                                      #   UsageQueryDto, AnalyticsReportDto, AnalyticsExportRequestDto, ...

apps/api/src/app.module.ts                   # EDIT — register AnalyticsModule
apps/api/src/audit/audit-recorder.service.ts # EDIT — spread ...ANALYTICS_ACTIONS into KNOWN_ACTIONS
apps/api/src/common/error-codes.ts           # EDIT — add ANALYTICS_SCOPE_DENIED, INVALID_DATE_RANGE
apps/api/src/config/env.ts                   # EDIT — ANALYTICS_REFRESH_SWEEP_ENABLED, ANALYTICS_MIN_COHORT_SIZE
apps/api/.env.example                        # EDIT — document the two new vars
apps/api/test/                               # NEW specs — us1-usage / us2-practitioner-ownscope /
                                             #   us3-revenue-gating / us4-export-audit / us5-vertical-sets /
                                             #   us6-suppression / us7-refresh-idempotency /
                                             #   analytics-tenant-isolation / analytics-reconciliation

packages/database/prisma/schema.prisma       # EDIT — 3 models + Organization back-relations (additive)
packages/database/prisma/migrations/20260612120000_analytics/migration.sql  # NEW (additive)

packages/shared/src/rbac.ts                  # EDIT — add analytics:read to PERMISSIONS + ROLE_PERMISSIONS
packages/shared/src/rbac.test.ts             # EDIT — matrix expectations for analytics:read
packages/shared/src/audit.ts                 # EDIT — ANALYTICS_ACTIONS + AnalyticsAction in the action union

packages/api-client/src/schema.ts            # REGEN — pnpm --filter @repo/api-client generate (committed)

apps/admin/src/pages/analytics/              # NEW — dashboard pages (usage / practitioner / revenue / vertical / compliance)
apps/admin/src/components/analytics/         # NEW — ChartWithTable (recharts + accessible <table>), filters, asOf badge
apps/admin/src/hooks/use-analytics.ts        # NEW — TanStack Query over @repo/api-client (reads + export)
apps/admin/src/app.tsx                        # EDIT — add /analytics routes
apps/admin/src/locales/en/*, hi/*            # EDIT — analytics label/metric/number-date keys
apps/admin/package.json                       # EDIT — add recharts
apps/admin/src/test/                          # NEW component tests + MSW handlers from the contract
```

**Structure Decision**: Web-application monorepo. Backend adds one self-contained
`apps/api/src/analytics/` module (the `AdminModule`/`AttendanceModule` sibling pattern — reuse,
never redefine, the audit/RBAC/tenant stack). Database adds three additive org-scoped models +
one additive migration (no rewrite of any other feature's model). Shared adds one read
permission + one audit-action group. Frontend adds an analytics page group + chart-with-table
components in the existing `apps/admin` SPA (the practitioner own-scope view is the same SPA's
own-scope surface; `apps/web` is out of scope for MVP analytics). Contract regen after the API
lands. This matches the existing scaffold's conventions exactly.

## Deferred dependencies

Per the orchestrator build-order rule (depend on already-built lower-numbered features; defer
V2; do not reshape source seams):

- **Predictive analytics & recommendations — this feature's own V2.** Not built now. The
  descriptive read-models (`AnalyticsDailyFact`) are the substrate a future predictive layer
  would sit atop; deferring it does not block it (spec C7 / Out of Scope).
- **No upstream port/stub seam to define.** Every consumed signal —
  009 (audit/timeline + `AuditPort`), 013 (attendance/certificates), 002/003
  (meetings/occurrences/links/arrivals), 004 (media telemetry), 008 (recordings), 012 (consent),
  014 (retention/compliance signals), 015 (billing/seats) — is **lower-numbered and already
  built**, consumed **read-only**. This feature introduces **no seam for a higher-numbered
  feature**.
- **Export audit reuses the existing 009 `AuditPort`.** No new audit store, no new audit seam
  — `analytics.exported` flows through the live `AuditRecorder` (hash-chained), the 013
  audited-export precedent.
- **This feature owns no capability an earlier feature stubbed**, so there is no stub→real
  binding replacement to perform here (it is purely additive: new read-models + new endpoints).

## Complexity Tracking

*No constitutional deviations. Table intentionally empty.*

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| — | — | — |
