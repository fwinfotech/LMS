# Checklist: Requirements — Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-015) has at least one acceptance scenario or user story.
- [x] Every success criterion (SC-001…SC-010) is measurable and stated user-observably.
- [ ] No [NEEDS CLARIFICATION] markers remain — the MVP-surface-set and per-surface state-catalog questions
  are resolved as-built (FR-016 / Assumptions) to the P1 home + course loop + shell; deferred surfaces are
  tracked as follow-ups.
- [x] Presentation-only scope confirmed — no new business rules or backend module (Art. III/XII).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read/write is tenant-scoped at the API; backend is the authority; the
  SPA never reveals out-of-tenant data.
- [x] Security & authz (Art. V): role-aware nav + route guard are advisory; the backend enforces every
  read; JWT `role` claim is used for display only, never trusted for authz.
- [x] Privacy/consent (Art. VI): no new personal-data flow introduced; consent-gated reads remain enforced
  by the backend.
- [n/a] Async/events (Art. VII/XIV): no jobs/outbox owned by this presentation-only feature.
- [x] API semantics (Art. X): `{ data, meta }` envelope consumed; typed errors (401→refresh,
  403/409/422→distinct UI states); `/v1` paths; catalog consumes a query filter; idempotent enroll/complete
  consumed from the backend.
- [~] Contract-first (Art. XI): consumed `/v1` operations recorded in `contracts/`; the generated
  `@repo/api-client` is the contract target — the as-built thin transport is a recorded deviation with a
  follow-up to bind the generated client.
- [x] Clean/Hexagonal (Art. XII): no business logic in the SPA; data access isolated in TanStack Query hooks;
  presentational components free of fetch logic.
- [x] Frontend/a11y (Art. XVI/XIX): design-system-only styling (`@repo/design-tokens` + `@repo/ui-web`);
  TanStack Query owns server state with correct invalidation; i18n en+hi; WCAG 2.1 AA on shipped surfaces;
  light/dark; reduced-motion; timezone-correct; INR-aware.
- [n/a] Audit (Art. II/IX): no sensitive backend action owned here; audit is written by the consumed modules.

## Tests (Art. XX)
- [x] Unit present and passing: transport (`api.test.ts`) and `decodeClaims` (`auth.test.ts`).
- [ ] Component/hook tests (nav role-gating, surface states, cache invalidation) — gap; documented follow-up.
- [ ] Integration / Playwright + axe e2e across learner and instructor journeys — gap; documented follow-up.
- [n/a] Safety-invariant test in `test:invariants:gate` — this feature owns no Article-II invariant; consumed
  invariants live in the backend modules' gates.

## Gates
- [x] `pnpm turbo run typecheck lint build` green (apps/web vite-built + typechecked).
- [~] `pnpm test:integration` + `pnpm test:invariants:gate` green at the repo level; this feature contributes
  unit tests only (no integration/invariant tests of its own).
