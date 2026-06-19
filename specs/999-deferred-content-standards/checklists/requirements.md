# Checklist: Requirements — Content Standards (SCORM / xAPI / LTI)

**Feature ID:** `999-deferred-content-standards`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

> **DEFERRED — NOT BUILT.** Every box below is intentionally **unchecked**: there is no implementation,
> no tests, and no contracts for this feature. The checklist becomes live only when the feature is
> promoted (see spec.md re-activation conditions). The single applicable gate today is the documented
> deferral itself.

## Deferral gate (the only thing required now)
- [x] The omission is recorded explicitly (this `specs/999-deferred-content-standards/` set), not silent.
- [x] Re-activation conditions are stated in `spec.md` (buyer demand + arch §16 confirmation + stable
  upstream slices).
- [x] Adjacent slices 012 and 013 are noted to carry the [NEEDS CLARIFICATION] that content-packaging is
  deferred and must not be assumed by their data models.

## Requirements coverage *(deferred — N/A until promoted)*
- [ ] Every functional requirement (FR-xxx) has at least one acceptance scenario.
- [ ] Every success criterion (SC-xxx) is measurable and verified by a test.
- [ ] No [NEEDS CLARIFICATION] markers remain (open: import-only vs. export; LTI consumer vs. provider;
  arch §16 packaging/transcode; library selection).

## Constitution compliance *(deferred — N/A until promoted)*
- [ ] Multi-tenancy (Art. IV): tenant-scoped, no cross-tenant path.
- [ ] Security & authz (Art. V): resource-scoped checks; public/launch routes rate-limited.
- [ ] Privacy/consent (Art. VI): learner PII crossing to an external tool is consent-gated.
- [ ] Async/events (Art. VII/XIV): idempotent import/result jobs; outbox; single subscriber.
- [ ] API semantics (Art. X): error codes, correlation IDs, Idempotency-Key, pagination, `/v1`.
- [ ] Contract-first (Art. XI): OpenAPI updated; client regenerated.
- [ ] Clean/Hexagonal (Art. XII): parser + LTI library behind ports; domain pure.
- [ ] Boundary validation (Art. XVIII): all external packages/LTI payloads Zod-validated.
- [ ] Frontend/a11y (Art. XVI/XIX): player/launch UI uses design-system, i18n, WCAG, light/dark,
  reduced-motion.
- [ ] Audit (Art. II/IX): sensitive actions hash-chained, append-only.

## Tests (Art. XX) *(deferred — none exist)*
- [ ] Unit (domain/use-cases) present and passing.
- [ ] Integration (repos/SQL/jobs/adapters) present and passing.
- [ ] ≥1 safety-invariant test in `test:invariants:gate` (INV-1 at-most-once; INV-2 tenant isolation;
  INV-3 invalid-payload no-write).

## Gates *(deferred — not run for this feature)*
- [ ] `pnpm turbo run typecheck lint build` green.
- [ ] `pnpm test:integration` + `pnpm test:invariants:gate` green.
