# Implementation Plan: Admin Experience

**Feature ID:** `031-admin-experience`
**Inputs:** `speckit-prompts/031-admin-experience/plan.md` · spec: `specs/031-admin-experience/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS for build/test tooling); React 19 for the
  admin SPA.
- **Primary Dependencies:** React 19 + Vite, React Router v7 (data router), TanStack Query v5, the
  auth-aware fetch transport from feature 005 over `@repo/api-client` (generated; no hand-written types),
  `@repo/ui-web`, `@repo/design-tokens`, `@repo/i18n` (react-i18next). No NestJS/Prisma here — frontend
  only; it calls the existing backend APIs (008/025/026/027/028).
- **Storage:** none owned here — server state lives in the TanStack Query cache keyed by area; durable
  data belongs to backends 008/025/026/027/028. No client persistence of PII; only non-sensitive UI
  preferences (theme, locale) persist locally.
- **Testing:** Vitest + Testing Library (claims-decode for role-aware UI, transport/refresh behavior);
  redaction-respecting renders rely on server-redacted responses. Playwright + axe e2e across the admin
  journeys is a documented follow-up (consistent with 030/032).
- **Target Platform:** admin SPA (`apps/admin`); no backend service and no `apps/mobile` in this feature.
- **Project Type:** Web application (SpecKit Option 2: backend + frontend) — frontend-only slice within
  the 4-app monorepo extension (apps/api, apps/worker, apps/web, apps/admin); touches only `apps/admin`
  and shared packages.
- **Performance Goals:** first meaningful content per area p95 < 2s up to 100k people; route transitions
  feel instant via query cache; bundle code-split per admin area; lists paged at the API.
- **Constraints:** every area gated behind authentication with org context explicit (IV) — UI guards
  mirror but never replace server authz (V); redaction is server-enforced, the UI displays only what the
  API returns (VI); audit views strictly read-only (no edit/delete path exists, II/IX); integration
  secrets never displayed in full after creation (only a prefix); typed errors / expired session surfaced
  as a recoverable redirect to sign-in (X); `/v1` on all calls (X); i18n + timezone-correct + INR-aware
  (XV); WCAG 2.1 AA, light/dark, reduced-motion (XVI).
- **Scale/Scope:** organizations up to ~100k people/enrollments; admin lists paged at the API;
  low-hundreds concurrent admin viewers per org; six admin areas (Overview, Reports, Audit, Integrations,
  Organizations, Retention), each independently routable.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. XIX frontend (React 19 + Vite SPA, React Router v7 data
  router, TanStack Query v5 owns server state — no duplication into a client store, generated client
  only); XVI accessibility & design system (WCAG 2.1 AA, `@repo/design-tokens` + `@repo/ui-web` only,
  light/dark, `prefers-reduced-motion`); XI contract-first (consume the existing OpenAPI-generated
  reads — no hand-typed routes); XVII strict TS (no `any`); X API semantics (`/v1`, typed-error
  plumbing); IV/V/VI tenant isolation + resource-scoped authz + privacy (route guard + area gates mirror
  server roles; redaction server-enforced; org context explicit via the transport); XV i18n
  (locale/timezone/INR formatting). This is a presentation-layer assembly: no new domain module, no new
  safety invariant.
- [x] Gate 2 (post-design): re-checked. As-built, the admin reads bind to small typed view interfaces
  declared in `lib/api-hooks.ts` over the auth transport rather than to the fully generated
  `@repo/api-client` types — a documented deviation (see Complexity Tracking), to be reconciled when the
  client adds the admin reads.

## Design notes

- **data-model.md:** no new persisted entities or VOs (frontend-only). The client-side view models the UI
  binds — `Record<string, number>` health/role-distribution maps, `CourseCompletion`, `AuditEntry`
  (redacted; chain-verify result), `WebhookEndpoint`, `ApiKeyRow` (masked secret — prefix only),
  `RetentionPolicy` — are declared as typed interfaces derived from the API response shapes. TanStack
  Query cache keys are per-area (`platform-health`, `role-distribution`, `completion-report`, `audit-log`,
  `audit-verify`, `webhook-endpoints`, `api-keys`, `retention-policy`). No new safety invariant; this
  feature consumes and must not bypass the existing ones (append-only audit, tenant-one,
  deny-when-consent-absent).
- **contracts/:** no new routes authored here; consume existing OpenAPI 3.1 reads — overview/reports/
  health from 027 (`GET /v1/analytics/platform-health|role-distribution|completion`), audit from 025
  (`GET /v1/audit`, `GET /v1/audit/verify`; redacted, read-only), integrations/api-keys from 028
  (`GET /v1/integrations/webhooks/endpoints`, `GET /v1/integrations/api-keys`), retention from 026
  (`GET /v1/retention/policy`). See `contracts/admin-reads.md`.
- **application:** not applicable (no backend application layer). The equivalent client layer is TanStack
  Query hooks wrapping the auth transport (`usePlatformHealth`, `useRoleDistribution`,
  `useCompletionReport`, `useAuditLog`, `useAuditVerify`, `useWebhookEndpoints`, `useApiKeys`,
  `useRetentionPolicy`) — each exposing loading/empty/error states.
- **infrastructure:** not applicable (no repositories/queues/SQL owned here). Reuses the feature-005
  auth-aware fetch transport (memory access token + refresh on 401, role decode for display only) and the
  route guard.
- **presentation:** `apps/admin` route tree (React Router v7 data router) under an `AppShell` with a
  `RequireAuth` guard at the protected layout; thin route components delegating to area views; left nav +
  org/role-aware chrome from `@repo/ui-web`.
- **frontend:** `apps/admin` assembled from `@repo/ui-web` + `@repo/design-tokens` — sidebar shell (nav:
  Overview, Reports, Audit, Integrations, Organizations, Retention), Overview with health KPIs + role
  distribution, Reports (completion), Audit (redacted trail + chain-verify badge), Integrations (webhook
  endpoints + masked API keys), Retention (policy), Organizations; full empty/loading/error states; i18n
  via `@repo/i18n`; theme toggle; a11y (keyboard nav, reduced-motion).
- **observability:** client surfacing of failed reads as recoverable states; correlation handled by the
  shared transport. No PII in any client attribute. The Platform-health view renders the Article-XIII
  operational signals exposed by 027.
- **quickstart.md:** run `apps/admin` against seeded backends; sign in as an organization admin; walk
  Overview → Reports → Audit (confirm read-only + chain-verify) → Integrations (masked key) → Retention →
  Organizations; then confirm an unauthenticated visitor is redirected to sign-in.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Admin reads typed via small local view interfaces in `lib/api-hooks.ts` rather than fully through the generated `@repo/api-client` types | Ships the role-gated console over the existing auth transport without blocking on adding every admin read to the generated client | Hand-writing types violates XI in spirit; reconcile by adding the admin reads to the owning backends' contracts and regenerating the client (documented follow-up) |
| Playwright + axe e2e deferred | Consistent with 030/032; unit (claims-decode, transport) + server-side invariants cover the safety properties | Skipping all UI verification rejected — claims-decode/transport units kept; e2e is the documented gap |
| Users / Access-&-Roles editing UI and report-export UX from the source prompt not built in this slice | The slice assembles the read/governance surfaces over existing backends; write flows (role change/invite, export request) are a follow-up | Building everything at once rejected to keep the slice shippable and gate-green; tracked as a gap |
