<!-- LUMEN DEFINITION-OF-DONE BLOCK — paste into .specify/templates/spec-template.md so every spec
     inherits these. Keeps per-feature /specify and /plan prompts lean: do NOT repeat these. -->

## Definition of Done (inherited by every feature — Lumen constitution)

Every feature, in addition to its own acceptance scenarios, is **not done** until:

- **Tests (Art. XX):** every code task ships with a test; unit (domain/use-cases), integration
  (repos/SQL/jobs/adapters), and contract (OpenAPI + generated client) tests pass; any safety
  invariant it touches is covered by `test:invariants:gate`.
- **Contract-first (Art. XI):** all new/changed routes are in the OpenAPI 3.1 doc; `@repo/api-client`
  is regenerated and consumed by the UI (no hand-written types).
- **Strict TS (Art. XVII):** compiles clean under strict mode, no `any`, on backend and frontend.
- **Clean/Hexagonal (Art. XII) & Use-case purity (Art. III):** business rules in the domain;
  controllers thin; infrastructure behind ports; use cases free of HTTP/SQL/Redis.
- **Multi-tenancy (Art. IV):** all tenant-scoped data carries `tenant_id`, is filtered by tenant, and
  has no cross-tenant path.
- **Security & authz (Art. V):** resource-scoped authorization enforced in the application layer;
  rate-limited where public; no secrets/PII in logs.
- **Privacy/consent (Art. VI):** any personal-data flow is consent-gated; data-subject rights honored;
  erasure via crypto-shred (never deletes audit).
- **Async/events (Art. VII, XIV):** jobs idempotent + retry-safe with DLQ; state changes emitted via
  the outbox; a single subscriber owns each event.
- **API semantics (Art. X):** machine-readable error codes + correlation IDs; `Idempotency-Key` on
  non-idempotent POSTs; pagination/filter/sort on collections; `/v1`.
- **Frontend (Art. XIX) & a11y/design-system (Art. XVI):** UI consumes `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`; TanStack Query owns server state; WCAG 2.1 AA; light/dark;
  `prefers-reduced-motion`; localized (Art. XV), timezone-correct, INR-aware.
- **Observability (Art. XIII):** traces/logs/metrics with correlation IDs; relevant operational
  signals emitted.
- **Audit (Art. II/IX):** sensitive actions write append-only, hash-chained `AuditRecord`s.
- **Gates green:** `pnpm turbo run typecheck lint build && pnpm turbo run test:integration &&
  pnpm test:invariants:gate` and `ci.yml` pass; one PR, tagged with the feature ID.
