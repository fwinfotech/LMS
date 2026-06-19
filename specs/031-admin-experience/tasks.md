# Tasks: Admin Experience

**Feature ID:** `031-admin-experience` · plan: `specs/031-admin-experience/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.
> Frontend-only slice: no schema/domain/infra layers are owned here. Reflects what was ACTUALLY built in
> `apps/admin`.

## Phase 1 — Setup
- [x] T001 [setup] `apps/admin` SPA scaffolding reused from feature 005 (React 19 + Vite, React Router v7
  data router, TanStack Query client `lib/query-client.ts`, i18n `lib/i18n.ts`, `@repo/ui-web` +
  `@repo/design-tokens`). [UX-A]

## Phase 2 — Auth transport & route guard
- [x] T010 [app] Port the auth transport `lib/auth.tsx` + `lib/api.ts` — memory access token,
  localStorage refresh, 401→refresh→retry, role decode for display only (`decodeClaims`, never trusted
  for authz). [A11Y, satisfies V/X]
- [x] T011 [test] Unit test `lib/auth.test.ts` for `decodeClaims` (role/sub/tenantId parse) and
  `lib/api.test.ts` for transport behavior.
- [x] T012 [app] `components/guard.tsx` `RequireAuth` route guard — redirect to `/login` when no session
  (mirrors but never replaces server authz). [satisfies V]
- [x] T013 [api] `router.tsx` React Router v7 data router: `AppShell` + protected `RequireAuth` layout
  wrapping the six admin areas; public `login`.

## Phase 3 — Server-state hooks (TanStack Query over the auth transport)
- [x] T020 [app] `lib/api-hooks.ts` typed read hooks: `usePlatformHealth`, `useRoleDistribution`,
  `useCompletionReport`, `useAuditLog`, `useAuditVerify`, `useWebhookEndpoints`, `useApiKeys`,
  `useRetentionPolicy` — each over `/v1` reads, query-cache-owned, per-area cache keys. [satisfies XI/XIX]
- [x] T021 [test] Render/behavior tests rely on the transport unit (T011); component renders bind to the
  redacted server responses. (e2e render/redaction journeys = documented follow-up.)

## Phase 4 — Presentation (admin areas)
- [x] T030 [api] `features/overview.tsx` — Overview: platform/operational health KPIs + role-distribution
  (donut), org-scoped. [FR-003, FR-010]
- [x] T031 [test] Covered by transport/claims units; visual + a11y e2e = follow-up.
- [x] T032 [api] `features/reports.tsx` — Reports: completion-by-course report. [FR-004]
- [x] T033 [api] `features/audit.tsx` — Audit & compliance: redacted, read-only trail + chain-verify
  badge; no edit/delete affordance. [FR-005, FR-006]
- [x] T034 [api] `features/integrations.tsx` — Integrations: webhook endpoints + API keys with secret
  masked to a prefix only. [FR-007]
- [x] T035 [api] `features/retention.tsx` — Retention: policy (purgeable classes + never-purged). [FR-008]
- [x] T036 [api] `organizations.tsx` — Organizations list over the authed transport (dead api-bridge
  removed). [FR-001]
- [x] T037 [api] `components/nav.tsx` + sidebar shell + `components/icons.tsx`: persistent navigation with
  org/role-aware chrome, theme toggle, empty/loading/error states. [FR-001, FR-009, FR-011]

## Phase 5 — Wire & cross-module
- [x] T040 [wire] `app.tsx` + `main.tsx`: mount the data router under the query client, theme provider,
  and i18n provider; six areas registered in `router.tsx`.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- This feature is a presentation-layer assembly and **introduces no new safety invariant**. It must not
  bypass the existing ones, all enforced server-side and relied upon by this UI:
  - [x] INV (inherited, 025): audit records are append-only / hash-chained — the console offers no edit or
    delete path and surfaces the chain-verify result; covered by 025's `test:invariants:gate`.
  - [x] INV (inherited, IV): every read is org/tenant-scoped server-side; the UI displays only the scoped,
    redacted data the API returns; covered by the owning backends' invariants.
  - [x] INV (inherited, 028): integration secrets are never returned in full — only a prefix — so the UI
    cannot display a full secret after creation; covered by 028's tests.

## Documented gaps (follow-ups, not blockers)
- Playwright + axe e2e admin journeys (non-admin-denied, cross-org-isolation, redaction renders).
- Users / Access-&-Roles editing UI (role change, invite, session revoke) and report-export UX.
- Reconcile admin read types with the generated `@repo/api-client` (XI) instead of local view interfaces.

## Run-3 frontend implementation (2026-06-19) — admin re-skin + charts
- [x] T-R3-ADM-1 [admin] Overview: enrollment-trend Sparkline (GET /v1/analytics/enrollment-trends)
  alongside the role-distribution Donut + platform-health KPIs.
- [x] T-R3-ADM-2 [admin] Re-skinned reports/audit/integrations/retention with PageHeader in the sidebar shell.
- [x] T-R3-ADM-3 [ui-web] Sparkline (area+line SVG) component added.
