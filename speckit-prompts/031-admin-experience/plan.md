Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build `apps/admin`: the internal admin console as a React 19 + Vite SPA consuming `@repo/api-client`
(generated, no hand-written types) over `@repo/design-tokens` + `@repo/ui-web`. Assemble role-gated
admin surfaces — Overview/KPIs, Users, Access & Roles, Audit & compliance (read-only, redacted),
Reports, Integrations & webhooks, and Platform health — on top of existing backends 008 (auth/roles/
sessions), 025 (append-only audit), 027 (analytics/reports/health), and 028 (integrations/webhooks/API
keys). This feature is a presentation-layer assembly: no new domain module, no new safety invariant — it
must honor the invariants and authorization already enforced server-side and add zero client-side trust.

Constitution Check (Gate 1 — pre-Phase 0): XIX frontend (React 19 + Vite SPA, React Router v7 data
router, TanStack Query v5 owns server state — no duplication into a client store, generated client only),
XVI accessibility & design system (WCAG 2.1 AA / GIGW, `@repo/design-tokens` + `@repo/ui-web` only — no
forked styles, light/dark, `prefers-reduced-motion`), XI contract-first (consume the OpenAPI-generated
`@repo/api-client`; if any read/shape is missing it is added to the owning backend's contract, never
hand-typed), XVII strict TS (no `any`), X API semantics (typed-error plumbing for 403 unauthorized/409
state/422 validation; pagination/filter/sort on every list; `/v1` + min-supported-client), IV/V/VI
tenant isolation + resource-scoped authz + privacy (route guards and area gates mirror server roles;
redaction is server-enforced and the UI never reconstructs PII; org context explicit), XV i18n (locale/
timezone/INR formatting). Re-run the same check at Gate 2 after Phase 1.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS for build/test tooling); React 19 for the
  admin SPA.
- Primary Dependencies: React 19 + Vite, React Router v7 (data router), TanStack Query v5, generated
  `@repo/api-client` (openapi-typescript + openapi-fetch), `@repo/ui-web`, `@repo/design-tokens`,
  `@repo/i18n` (react-i18next), light Zustand/Context only where genuinely needed; no NestJS/Prisma in
  this feature (it is frontend-only and calls the existing APIs).
- Storage: none owned here — server state lives in the TanStack Query cache keyed by org + filters;
  durable data belongs to backends 008/025/027/028. No client persistence of PII; only non-sensitive UI
  preferences (theme, locale) persisted locally.
- Testing: Vitest + Testing Library (components, guards, redaction-respecting renders, typed-error
  handling), contract tests against `@repo/api-client` (admin reads/writes stay in sync with the
  OpenAPI doc), Playwright + axe e2e across the admin journeys (sign-in-as-admin → overview → users →
  access change → audit → reports/export → integrations → health), including a non-admin-denied journey
  and a cross-org-isolation journey.
- Target Platform: admin SPA (`apps/admin`); no backend service and no `apps/mobile` in this feature.
- Project Type: Web application (SpecKit Option 2: backend + frontend) — frontend-only slice within the
  4-app monorepo extension (apps/api, apps/worker, apps/web, apps/admin; this feature touches only
  apps/admin and shared packages; no apps/mobile).
- Performance Goals: first meaningful content per area p95 < 2s up to 100k people; list first-page p95 <
  2.5s at up to 100k records; health view refresh <= 60s; route transitions feel instant via query
  cache + prefetch; bundle code-split per admin area.
- Constraints: every area role-gated to admin (V) with org context explicit (IV) — UI guards mirror but
  never replace server authz; redaction is server-enforced, UI displays only what the API returns (VI);
  audit views strictly read-only (no edit/delete path exists, II/IX); typed errors 403/409/422 surfaced
  as recoverable states (X); pagination/filter/sort + `/v1` on all lists (X); i18n + timezone-correct +
  INR-aware (XV); WCAG 2.1 AA, light/dark, reduced-motion (XVI); access changes/invitations performed
  via the auth API which records the audit entry (this UI does not write audit directly).
- Scale/Scope: organizations up to ~100k people/enrollments; admin lists (people, audit, integrations)
  paged; low-hundreds concurrent admin viewers per org; seven admin areas, each independently routable
  and testable.

Design notes:
- data-model.md: no new persisted entities or VOs (frontend-only). Document the client-side view models
  the UI binds — `OrgOverview`, `AdminPersonRow`, `AccessChangeForm`, `InvitationRow`, `AuditEntryView`
  (redacted), `ReportView` + `ExportRequestView`, `IntegrationRow` + `ApiKeyView` (masked secret),
  `HealthIndicatorView` — each derived strictly from `@repo/api-client` response types; TanStack Query
  cache-key scheme (org id + area + filters/page) and invalidation rules (invalidate people/audit after
  an access change). State explicitly: no new safety invariant; this feature consumes and must not
  bypass the existing ones (append-only audit, tenant-one, deny-when-consent-absent).
- contracts/: no new routes authored here; consume existing OpenAPI 3.1 reads/writes — overview/reports/
  health from 027 (`GET /v1/analytics/*`), audit query from 025 (`GET /v1/audit/*`, redacted, read-only),
  users/roles/sessions/invitations from 008 (`GET /v1/users`, `PATCH .../role`, `POST .../invitations`,
  session revoke), integrations/webhooks/api-keys from 028. If any field the console needs is absent,
  add it to the owning backend's contract and regenerate `@repo/api-client` — never hand-write types.
  Verify the generated client covers every admin call via contract tests.
- application: not applicable (no backend application layer in this feature). The equivalent client layer
  is TanStack Query hooks wrapping `@repo/api-client` (e.g. `useOrgOverview`, `useAdminUsers`,
  `useChangeRole`, `useAuditEntries`, `useReports`, `useRequestExport`, `useIntegrations`,
  `usePlatformHealth`) — each handling 403/409/422 typed errors and exposing loading/empty/error states.
- infrastructure: not applicable (no repositories/queues/SQL/cache adapters owned here). Reuse the
  feature-005 auth-aware fetch/refresh interceptor and route guards; rely on server-side rate limits.
- presentation: `apps/admin` route tree (React Router v7 data router) with an admin-role route guard at
  the layout level plus per-area gates; thin route components delegating to area views; Idempotency-Key
  forwarded by the generated client on non-idempotent writes (role change, invitation, export request).
- frontend: apps/admin assembled from `@repo/ui-web` + `@repo/design-tokens` — top bar with org chip +
  theme toggle, left nav (Overview, Users, Access & Roles, Audit, Reports, Integrations, Platform
  health), stat tiles/charts on Overview, paged/filterable tables for Users/Audit/Integrations, an
  Access & Roles editor (role change + revoke + invite with confirmation), a read-only Audit detail
  panel (no mutate affordances), Reports with filter + export-request/ready UX, a Platform-health panel
  with refresh cadence indicator; full empty/loading/error/denied states; i18n via `@repo/i18n`,
  timezone-correct dates, INR-aware numbers; a11y (keyboard nav, focus management, accessible
  table/chart summaries, reduced-motion) as acceptance criteria.
- observability: client spans/breadcrumbs for area loads and admin actions (no PII in attributes;
  tag org id + area + correlation id from the API response); surface and report typed API errors to
  Sentry; the Platform-health view renders the Article-XIII operational signals exposed by 027.
- quickstart.md: run `apps/admin` against seeded backends; sign in as an organization admin; walk
  Overview → Users (search) → Access & Roles (change a role, see sessions ended) → Audit (find the
  recorded change, confirm read-only + redaction) → Reports (filter + export) → Integrations (view
  deliveries, mask a key) → Platform health; then sign in as a non-admin and confirm every area is
  refused, and confirm cross-org isolation with a second organization.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the
tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check
at both gates.
