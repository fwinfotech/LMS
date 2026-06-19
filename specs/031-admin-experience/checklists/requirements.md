# Checklist: Requirements — Admin Experience

**Feature ID:** `031-admin-experience`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-012) maps to an acceptance scenario in spec.md.
- [x] Every success criterion (SC-001…SC-008) is user-observable; SC-002/SC-005/SC-006 are enforced by
  server-side authz, the append-only audit invariant, and secret-prefix masking respectively.
- [~] [NEEDS CLARIFICATION] markers remain and are tracked: MVP area/report scope, per-role redaction
  rules, and cross-org super-admin scope (see spec.md Assumptions / inferred notes).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read is org/tenant-scoped server-side; UI shows only scoped data.
- [x] Security & authz (Art. V): `RequireAuth` guard mirrors server roles; role decode is display-only,
  never trusted for authorization; the server enforces the real check.
- [x] Privacy/consent (Art. VI): redaction is server-enforced; the UI never reconstructs PII and persists
  no PII locally.
- [n/a] Async/events (Art. VII/XIV): no jobs/events owned in this frontend slice.
- [x] API semantics (Art. X): `/v1` reads; expired session → recoverable redirect to sign-in.
- [~] Contract-first (Art. XI): consumes existing OpenAPI reads; admin reads typed via local view
  interfaces pending reconciliation with the generated client (tracked deviation).
- [n/a] Clean/Hexagonal (Art. XII): no backend layers owned; server state owned by the query cache.
- [x] Frontend/a11y (Art. XVI/XIX): `@repo/ui-web` + `@repo/design-tokens`; TanStack Query owns server
  state; light/dark; reduced-motion; i18n (en/hi), timezone-correct, INR-aware.
- [x] Audit (Art. II/IX): no edit/delete affordance; chain-verify result surfaced; relies on 025's
  append-only, hash-chained record.

## Tests (Art. XX)
- [x] Unit present and passing: `lib/auth.test.ts` (claims decode), `lib/api.test.ts` (transport).
- [n/a] Integration (repos/SQL/jobs) — none owned in this frontend slice.
- [x] Safety invariants inherited from owning backends (025 audit append-only/chain, IV tenant scope, 028
  secret-prefix) covered by their `test:invariants:gate`.
- [ ] e2e (Playwright + axe) admin journeys — documented follow-up.

## Gates
- [x] `pnpm turbo run typecheck lint build` green (Vite-built + typechecked).
- [x] Unit tests green; integration/invariants for the relied-upon backends green at merge (c42e8c8).
