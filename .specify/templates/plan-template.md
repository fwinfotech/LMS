# Implementation Plan: [FEATURE NAME]

**Feature ID:** `NNN-slug`
**Inputs:** `speckit-prompts/NNN-slug/plan.md` · spec: `specs/NNN-slug/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24)[; React 19 / RN New Arch for UI].
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis/BullMQ, @nestjs/swagger[,
  TanStack Query v5, React Router v7 / React Navigation v7, @repo/ui-*].
- **Storage:** PostgreSQL — models […]; raw SQL for [hot/reporting/locking].
- **Testing:** Vitest — unit/integration/contract[/invariant].
- **Target Platform:** [api | worker | web SPA | admin SPA | RN mobile].
- **Project Type:** [SpecKit structure option; 4-app monorepo extension if UI].
- **Performance Goals:** [p95/p99, throughput].
- **Constraints:** tenant isolation (IV), consent gate (VI), append-only audit (II/IX), Idempotency-Key
  (X), pagination + /v1 (X), [feature-specific].
- **Scale/Scope:** [expected volumes].

## Constitution Check

- [ ] Gate 1 (pre-research): no violations, or deviations recorded below.
- [ ] Gate 2 (post-design): re-checked.

## Design notes

- **data-model.md:** entities/VOs/invariants/events; Prisma models; indexes; migrations(+extra).
- **contracts/:** REST routes in OpenAPI 3.1; typed errors (403 consent / 409 transition / 422 validation);
  regenerate `@repo/api-client`.
- **application:** use cases (Command/Query …); transactional boundaries; emit events via outbox.
- **infrastructure:** Prisma repos implementing domain ports; adapters; Redis cache; BullMQ queues; SKIP LOCKED.
- **presentation:** thin controllers; DTOs; guards (tenant scope + policy); Idempotency-Key on POSTs.
- **frontend:** apps/[web|admin|mobile] screens via TanStack Query over `@repo/api-client`; design system; i18n; a11y.
- **observability:** spans/log fields/SLO signals.
- **quickstart.md:** run + demo the slice end-to-end.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| — | — | — |
