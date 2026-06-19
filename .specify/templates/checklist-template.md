# Checklist: [TYPE] — [FEATURE NAME]

**Feature ID:** `NNN-slug`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [ ] Every functional requirement (FR-xxx) has at least one acceptance scenario.
- [ ] Every success criterion (SC-xxx) is measurable and verified by a test.
- [ ] No [NEEDS CLARIFICATION] markers remain (or each is tracked).

## Constitution compliance
- [ ] Multi-tenancy (Art. IV): tenant-scoped, no cross-tenant path.
- [ ] Security & authz (Art. V): resource-scoped checks; public routes rate-limited.
- [ ] Privacy/consent (Art. VI): personal-data flows gated; erasure preserves audit.
- [ ] Async/events (Art. VII/XIV): idempotent jobs; outbox; single subscriber.
- [ ] API semantics (Art. X): error codes, correlation IDs, Idempotency-Key, pagination, `/v1`.
- [ ] Contract-first (Art. XI): OpenAPI updated; client regenerated.
- [ ] Clean/Hexagonal (Art. XII): domain pure; infra behind ports.
- [ ] Frontend/a11y (Art. XVI/XIX): design-system, i18n, WCAG, light/dark, reduced-motion.
- [ ] Audit (Art. II/IX): sensitive actions hash-chained, append-only.

## Tests (Art. XX)
- [ ] Unit (domain/use-cases) present and passing.
- [ ] Integration (repos/SQL/jobs/adapters) present and passing.
- [ ] ≥1 safety-invariant test in `test:invariants:gate`.

## Gates
- [ ] `pnpm turbo run typecheck lint build` green.
- [ ] `pnpm test:integration` + `pnpm test:invariants:gate` green.
