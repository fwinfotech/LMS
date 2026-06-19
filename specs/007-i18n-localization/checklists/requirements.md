# Checklist: Requirements — Internationalization & Localization

**Feature ID:** `007-i18n-localization`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-013) has at least one acceptance scenario or test
  (resolution FR-003/005 → `resolve.test.ts`; formatting FR-006/008 → `format.test.ts`; VOs FR-006 →
  `locale.test.ts`; listing FR-009 → `GET /v1/locales`).
- [x] Every success criterion (SC-001…SC-006) is measurable and verified (SC-002 fallback, SC-003
  timezone, SC-004 INR grouping by tests; SC-001/005/006 by switcher + registry design).
- [ ] No [NEEDS CLARIFICATION] markers remain — **3 tracked, non-blocking:** FR-002 next regional
  languages; FR-007 default timezone (implemented `Asia/Kolkata`); FR-013 RTL early-release scope (none).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): resolution is per-request/per-user; no new tenant-scoped persistence; no
  cross-tenant path. Org-level defaults (006) plug in later without schema change.
- [x] Security & authz (Art. V): `GET /v1/locales` is public, non-sensitive, rate-limited by the platform
  layer; no secrets/PII in the resolved-locale logs.
- [x] Privacy/consent (Art. VI): no personal-data write introduced beyond what 010 consent-gates.
- [N/A] Async/events (Art. VII/XIV): no jobs/outbox/events in this feature.
- [x] API semantics (Art. X): `/v1`, correlation IDs; the listing is idempotent (GET, no Idempotency-Key);
  422 only for an invalid requested locale value (VO validation).
- [x] Contract-first (Art. XI): `GET /v1/locales` in OpenAPI 3.1; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): `resolveLocale`/formatters are pure; thin `LocalesController`; boundary
  middleware resolves locale, inner layers receive it explicitly.
- [x] Frontend/a11y (Art. XVI/XIX): web+admin switcher via shared `@repo/i18n` + design system; TanStack
  Query owns the listing; preference in light Context; light/dark + reduced-motion honored.
- [N/A] Audit (Art. II/IX): no sensitive state-changing action here.

## Tests (Art. XX)
- [x] Unit (domain/use-cases): `locale.test.ts`, `resolve.test.ts`, `format.test.ts` present and passing.
- [x] Integration: `GET /v1/locales` + boundary `Content-Language` (boot-verified).
- [x] Safety invariants: store-UTC/render-local + fallback-never-blank asserted in `format.test.ts` /
  `resolve.test.ts` (run under the unit gate; no DB-backed invariant table for this feature).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (feature merged, boot-verified).
