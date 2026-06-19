# Implementation Plan: Web Experience (Learner + Instructor)

**Feature ID:** `030-web-experience`
**Inputs:** `speckit-prompts/030-web-experience/plan.md` · spec: `specs/030-web-experience/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This feature is a **presentation-layer assembly** in `apps/web`. It ships **no new backend module and
defines no new business rules** (Art. III/XII): it composes already-delivered backend capabilities
(011-024) through the generated `@repo/api-client` only, with TanStack Query owning all server state.
The backend remains the sole enforcement authority for tenant- and role-scoping.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS for tooling/build); React 19 SPA targeting
  evergreen browsers.
- **Primary Dependencies:** React 19 + Vite, React Router v7 (data router, `react-router-dom`), TanStack
  Query v5, `@repo/ui-web` + `@repo/design-tokens` (design system), `@repo/i18n` (react-i18next), light
  Context for ephemeral UI state (auth/session, theme). No backend dependencies added (no NestJS / Prisma /
  Redis / BullMQ here). *(As-built: typed request/response shapes are read through a thin envelope-aware
  `apiFetch` over the `/v1` API; the generated `@repo/api-client` is the canonical contract and remains the
  no-hand-written-types target — see Complexity Tracking.)*
- **Storage:** none owned by this feature — no database, no schema changes. All data is read/written through
  the `/v1` API. Client-side persistence is limited to the refresh credential and theme/org/email
  preference in `localStorage` (cache, not source of truth — Art. VIII); the access token is held in
  memory only.
- **Testing:** Vitest + Testing Library — component/hook units (JWT-claim decode for role-aware UI, the
  401→refresh→retry transport, typed-error mapping). Contract alignment via the generated `@repo/api-client`
  and the `{ data, meta }` envelope. Playwright + axe e2e across learner and instructor journeys is a
  documented follow-up.
- **Target Platform:** web SPA (`apps/web`) only — no api, worker, admin, or mobile changes.
- **Project Type:** SpecKit "Web application" structure, frontend-only slice — touches only `apps/web`
  within the 4-app monorepo (apps/api, apps/web, apps/admin, apps/mobile). The admin SPA is feature 031 and
  the RN mobile app is feature 032, both out of scope here.
- **Performance Goals:** first meaningful content for primary screens p95 < 2.5s on typical broadband; route
  transitions p95 < 300ms with cached data; home reflects new lesson completion within 5s of return (via
  query invalidation/refetch); lean initial route bundle via route-level code-splitting.
- **Constraints:** tenant isolation surfaced from the API with the backend as authority (IV);
  resource-scoped authz drives route guards and conditional nav, never the only enforcement (V); typed-error
  handling — 401→refresh, 403/409/422 mapped to distinct UI states (X); pagination/filter/sort consumed on
  collection screens (catalog) (X); `/v1` respected via the transport (X); design-system-only styling with
  light/dark + reduced-motion + WCAG 2.1 AA (XVI); localized + timezone-correct + INR-aware (XV); strict TS
  no `any` (XVII).
- **Scale/Scope:** both roles (learner, staff) across the as-built surfaces — login, learner home,
  catalog, course view — plus the shared role-aware navigation shell, theming, route guard, and the
  loading/empty/error system; designed for learners with dozens of enrollments. The remaining specified
  surfaces (assessment-taking, grades, certificates, calendar, notifications, messages, global search) are
  deferred follow-ups over the same backend.

## Constitution Check

- [x] **Gate 1 (pre-research):** Presentation-only confirmed — no business logic in the SPA (Art. II/III/
  XII); all rules stay in the backend modules it consumes. Data access is over the `/v1` API via a thin
  auth-aware transport; the generated `@repo/api-client` is the contract target (Art. XI — see deviation).
  TanStack Query owns server state, no duplication into a client store (Art. XIX). Routing/visibility is
  role- and tenant-aware with the backend as authority; the UI surfaces 401/403/409/422 (Art. IV/V/X).
  Consumes `@repo/design-tokens` + `@repo/ui-web` only — light/dark + reduced-motion + WCAG (Art. XVI);
  localized/timezone-correct/INR-aware (Art. XV); strict TS no `any` (Art. XVII).
- [x] **Gate 2 (post-design):** Re-checked. The SPA carries no business rules; server state lives in
  TanStack Query with correct invalidation (recording lesson completion invalidates `progress`; enrolling
  invalidates `enrollments`); role-aware nav and the route guard are advisory only with the backend as
  enforcement authority; styling is design-system-only and localized; strict TS clean. Deviations recorded
  below. This feature owns no Article-II safety invariant of its own; its e2e MUST assert consumed behaviors
  (no duplicate enrollment surfaced, no out-of-tenant/out-of-role data shown) — currently covered by unit
  tests plus the deferred Playwright+axe suite.

## Design notes

- **data-model.md (n/a — view models / query keys):** no persistence model. Surfaces map to TanStack Query
  keys over the `/v1` API: `['catalog', q]` → `GET /v1/catalog/courses?q=`; `['enrollments', accountId]` →
  `GET /v1/me/enrollments`; `['progress', courseId]` → `GET /v1/courses/:id/progress`. Mutations:
  `POST /v1/courses/:id/enroll` invalidates `['enrollments']`; `POST /v1/courses/:id/lessons/:lid/complete`
  invalidates `['progress', courseId]` (which the home reads). The four canonical surface states
  (loading/empty/error/ready) are the reusable rendering contract.
- **contracts/:** **no new routes** — this feature is a consumer. `contracts/consumed-operations.md` records
  exactly which existing `/v1` operations each surface depends on and asserts they are the SPA's only data
  access. Any missing/mis-shaped operation is raised as a contract gap against the owning backend feature
  rather than hand-written.
- **application:** n/a (no backend application layer). On the client, data access lives in typed TanStack
  Query hooks (`lib/api-hooks.ts`) wrapping the transport; presentational components stay free of fetch
  logic; a small typed-error class (`ApiError`) carries status + code for 403→not-available / 409→conflict /
  422→inline-validation mapping.
- **infrastructure:** n/a (no Prisma/Redis/queues). The only "infrastructure" is the 005 query client, the
  auth-aware fetch with 401→refresh→retry (`lib/api.ts`) + the `AuthProvider`/`useAuth` bridge
  (`lib/auth.tsx`) + route guard (`components/guard.tsx`), the i18n provider, and the theme provider — all
  reused. The access token is in memory; the refresh credential persists in `localStorage` with explicit
  fallback to sign-out when absent.
- **frontend:** `apps/web` — the role-aware navigation shell (`components/nav.tsx`: learners get
  Dashboard/Catalog; staff also get Teach) with org/user chip and theme toggle; Login (`features/login.tsx`);
  the learner Home (`features/dashboard.tsx`: continue-learning hero + my courses + deadlines area + counts);
  Catalog (`features/catalog.tsx`: search + enroll); Course view (`features/course.tsx`: progress +
  mark-complete). All via TanStack Query over the `/v1` API; styled only with `@repo/design-tokens` +
  `@repo/ui-web`; every surface ships loading/empty/error/ready; i18n en+hi with timezone + INR; light/dark +
  `prefers-reduced-motion`; WCAG 2.1 AA (labeled controls, visible focus, `role="alert"` on errors).
- **observability:** client-side error reporting (Sentry) with correlation propagation to the API, route-
  change + query-error breadcrumbs, and first-meaningful-content performance marks are the intended wiring;
  live Sentry/OTel wiring is a documented follow-up (no PII or tokens in client logs).
- **quickstart.md:** seed a demo tenant with an enrolled learner; run `apps/web`; sign in as the learner;
  resume from home in one action; complete a lesson and see home update; browse + enroll from catalog; toggle
  dark theme; sign in as an instructor and see the Teach destination appear.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Data read through a thin envelope-aware `apiFetch` rather than the generated `@repo/api-client` typed methods | As-built MVP wired hooks directly to the `/v1` paths and the `{ data, meta }` envelope ahead of broad client generation; keeps the slice shippable while the OpenAPI surface stabilizes | Generating + binding the full client for every consumed operation was deferred to keep the first web slice small; the generated client remains the contract target and the migration is a documented follow-up (Art. XI) |
| Several specified surfaces (assessment-taking, grades, certificates, calendar, notifications, messages, global search) deferred | Scope-managed first web slice focused on the P1 home + course loop and the shell; backend capabilities exist and can be assembled later | Building all 9 surfaces at once would have delayed a usable learner experience; each deferred surface is a documented follow-up consuming already-delivered backend modules 017-024 |
| Role-aware UI decodes the JWT `role` claim client-side for nav | Needed to render the correct destinations without an extra round-trip | The claim is used for display only and is explicitly never trusted for authorization — the backend enforces every read (Art. V) |
