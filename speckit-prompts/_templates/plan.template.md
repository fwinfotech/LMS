# `/speckit.plan` template (TECH)

Paste into `/speckit.plan`. This is where the stack goes. Comply with the constitution and run the
**Constitution Check at both gates** (before Phase 0, re-check after Phase 1). Populate SpecKit's nine
Technical-Context fields explicitly; route detail to the design artifacts.

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS)[; React 19 / RN New Arch for UI].
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis/BullMQ, @nestjs/swagger[,
  TanStack Query v5, React Router v7 / React Navigation v7, @repo/ui-*].
- Storage: PostgreSQL — models <…>; raw SQL for <hot/reporting/locking>.
- Testing: Vitest — unit/integration/contract/async[/load] as relevant.
- Target Platform: <api | worker | web SPA | admin SPA | RN mobile>.
- Project Type: <ONE SpecKit structure option; note 4-app monorepo extension if UI>.
- Performance Goals: <p95/p99, throughput>.
- Constraints: tenant isolation (IV), consent gate (VI), append-only audit (II/IX), Idempotency-Key
  (X), pagination + /v1 (X), <feature-specific>.
- Scale/Scope: <expected volumes>.

Design notes:
- data-model.md: entities/VOs/invariants/events <…>; Prisma models; indexes; migrations(+extra).
- contracts/: REST routes <…> in OpenAPI 3.1; typed errors (403 consent / 409 transition / 422
  validation); regenerate @repo/api-client.
- application: use cases <Command/Query …>; transactional boundaries; emit events via outbox.
- infrastructure: Prisma repos implementing domain ports; <adapters>; Redis cache (TTL/keys); BullMQ
  queues <…>; SKIP LOCKED <…>.
- presentation: thin controllers; DTOs; guards (tenant scope + policy/ability); Idempotency-Key on
  POSTs.
- frontend: apps/<web|admin|mobile> <screens> via TanStack Query over @repo/api-client; design system;
  i18n; a11y.
- observability: spans/log fields/SLO signals.
- quickstart.md: run + demo the slice end-to-end.

<STANDARD PLAN SUFFIX>
```

**Standard plan suffix** (inline at the end of every plan prompt):
> Backend per `references/backend-stack.md`, frontend per `references/frontend-stack.md`, UI per
> `references/design-system.md` (`@repo/design-tokens` + `@repo/ui-web`/`@repo/ui-native`). OpenAPI-
> first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article
> XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the
> constitution compliance check at both gates.
