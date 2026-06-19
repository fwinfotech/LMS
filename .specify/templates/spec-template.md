# Feature Specification: [FEATURE NAME]

**Feature ID:** `NNN-slug`
**Status:** [Draft | Planned | Implemented]
**Inputs:** `speckit-prompts/NNN-slug/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

[One-line what & why — the business outcome, for a user/role.]

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As a [role], I want [capability], so that [outcome].
  - Acceptance (Given/When/Then): …
- **P2:** As a [role], I want […], so that […].
- **P3:** …

## Functional requirements

- **FR-001:** The system MUST [observable behavior — no tech, no status codes].
- **FR-002:** The system MUST […].
- *(mark ambiguities)* [NEEDS CLARIFICATION: …]

## Key entities (plain-language business concepts)

- **[Concept]:** [meaning; key attributes; relationships].

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** [e.g. a learner can enroll and reach the first lesson in ≤ 3 steps].
- **SC-002:** [e.g. 95% of <action> complete within <N> seconds].

## Assumptions

- Assumes feature(s) [NNN] are delivered (provide [capability]).
- [tech-agnostic defaults]; open questions as [NEEDS CLARIFICATION: …].

**Implements** [CAPABILITY-IDs]; **satisfies** Articles […].

---

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit + integration + contract pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** new/changed routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`.
- **Clean/Hexagonal (Art. XII) & use-case purity (Art. III):** rules in the domain; thin controllers;
  infra behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** tenant-scoped data carries `tenant_id`, filtered by tenant, no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization in the application layer; rate-limited where
  public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** personal-data flows consent-gated; data-subject rights honored; erasure
  via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes via outbox; one
  subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass.
