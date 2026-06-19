# Checklist: BOOTSTRAP — Frontend foundation

**Feature ID:** `005-frontend-foundation`

> A quality gate, not a task list. Bootstrap / TECH slice: no `spec.md`, no domain logic, no Art-II
> safety invariants. Items are traceable to the input plan or a constitution article. N/A items note why.

## Requirements coverage (from the input plan)
- [x] Three app shells scaffolded — `apps/web`, `apps/admin`, `apps/mobile`.
- [x] Provider stack present (QueryClientProvider → ThemeProvider → I18n → Router/Navigation → Auth).
- [x] Auth-agnostic transport: token attach + 401→refresh→single-retry + logout-on-refresh-failure.
- [x] Typed-error plumbing: 403 / 409 / 422 surface distinctly via `ApiError.code`.
- [x] Route-guard contract: public / authenticated / role-scoped.
- [x] i18n en/hi at the boundary with INR + timezone formatters.
- [x] Theme toggle light/dark persisted; `prefers-reduced-motion` honored.
- [x] Mobile React Navigation v7 + Metro monorepo config (offline core deferred to 032).
- [ ] Shared `@repo/query-client` / `@repo/auth-web` packages — **deviation:** plumbing lives per-app
  in `src/lib`; only `@repo/i18n` is a package (documented in plan Complexity Tracking).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): `X-Org-Id` sent on auth; tenant carried in session context; no
  cross-tenant client path. (Server enforces.)
- [x] Security & authz (Art. V): JWT claims used **display-only**; authz enforced server-side; access
  token in memory, refresh in storage; no token logged.
- [ ] Privacy/consent (Art. VI): **N/A** — no personal-data flows owned here (consent UI = 030).
- [ ] Async/events (Art. VII/XIV): **N/A** — no jobs/outbox in the frontend foundation.
- [x] API semantics (Art. X): apps consume `{data}`/`{error}` envelope, send `/v1`; error `code`
  surfaced; min-supported-client header documented.
- [~] Contract-first (Art. XI): apps honor the 001 contract envelope; **binding generated
  `@repo/api-client` directly + a fail-on-drift check is a documented follow-up.**
- [x] Clean/Hexagonal (Art. XII): transport behind an `AuthBridge` port; UI consumes hooks, no
  ad-hoc fetch per call site.
- [x] Frontend/a11y (Art. XVI/XIX): design-system only, i18n, light/dark, reduced-motion; TanStack
  Query owns server state. (WCAG axe smoke = documented follow-up.)
- [ ] Audit (Art. II/IX): **N/A** — no sensitive server actions owned here.

## Tests (Art. XX)
- [x] Unit: transport (token/refresh/typed-error), auth `decodeClaims`, i18n format/resolve, mobile
  offline-sync seam.
- [ ] Integration (repos/SQL/jobs): **N/A** — no backend in this slice.
- [ ] ≥1 safety-invariant test: **N/A** — no Art-II invariant owned (no domain logic).
- [ ] Playwright + axe a11y smoke (web/admin) + Detox/Maestro mobile boot smoke — **documented
  follow-up.**

## Gates
- [x] `pnpm turbo run typecheck lint build` green (web/admin build; mobile typecheck + lint).
- [x] `pnpm gate` green (no integration/invariant gate applicable to this slice).
