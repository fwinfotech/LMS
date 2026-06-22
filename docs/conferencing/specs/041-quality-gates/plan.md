## Implementation Plan: 041-quality-gates

### Technical Context
- Stack: existing Vitest 4 (apps/web + apps/admin jsdom, apps/api node/swc), @testing-library/react, openapi-msw, NestJS test harness (apps/api/test/helpers.ts). New dep: axe-core only.
- NO new module, port, schema, migration, audit action, RBAC permission, env flag, cron, controller, or DTO. api-client is NOT regenerated (no contract change).
- Gate chain lives in root package.json (`pnpm -r typecheck && lint && test && build`); 041 adds `gate:security` + `gate` and a scripts/ dir (none exists today).

### Constitution Check
- Article XV (tests mandatory): every gate is itself a test/script; red-fixture proof per gate.
- Article IX (accessibility): a11y gate operationalizes WCAG 2.2 AA on participant surfaces.
- Article VII (tenant isolation): matrix asserts the existing org-scoped 404 behavior (org-scoped.decorator.ts) across domains.
- Article XIV (audit PII-free): generalized scrub coverage across all *_ACTIONS catalogs (audit-recorder.service.ts FORBIDDEN_KEY).
- Article XX (single mock layer): a11y tests reuse the openapi-msw typed server — no new mock layer.

### Architecture Decisions
1. **Reuse, don't add a module.** Gates are *.test.{ts,tsx} (web/admin) + *.spec.ts (api) + one node script. They piggyback the existing Vitest include globs and helpers.
2. **axe-core directly, not jest-axe.** jest-axe couples to jest's expect.extend; a thin vitest-native `expectNoA11yViolations(container)` (apps/web/src/test/a11y.ts) keeps the matcher in our control and avoids a jest dependency.
3. **Disable color-contrast in jsdom.** jsdom has no layout engine; structural WCAG tags only. Contrast is a real-browser follow-up.
4. **Matrix is data, not code.** ISOLATION_MATRIX is an exported table so a new org-scoped surface is one row, not a new spec file — this is the cross-cutting backstop ON TOP of the ~22 existing per-feature *-tenant-isolation.spec.ts (which stay).
5. **Security gate is advisory-where-it-must-be.** pnpm audit hard-fails only on NEW high/critical (allowlist for unfixable upstream); secret-scan hard-fails on any diff match not in secret-scan-allow.txt.
6. **Prove every gate red.** Each gate ships with a documented (then removed/skipped) red fixture so it is demonstrably non-vacuous.

### Request-scope / cycle traps
- None. No request-scoped providers (TenantPrismaService/RequestActor) are introduced; the matrix uses the public api() helper with real tokens, hitting the existing request-scoped stack unchanged. No @Global registry, no onModuleInit self-registration, no dependency cycle risk (no new providers at all).

### Phasing
- Phase 0: add axe-core devDep, create scripts/ + a11y helpers.
- Phase 1 (US1): three participant a11y gates, each red-proven.
- Phase 2 (US2): isolation matrix + positive control, red-proven.
- Phase 3 (US3): generalized PII spec + security-gate.mjs, red-proven.
- Phase 4: wire root package.json `gate`/`gate:security`, update CLAUDE.md.

### Gate (must be green)
`pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` then `pnpm gate:security`. No openapi:emit / api-client generate (no controller/DTO change). API suite stays sharded (vitest --shard=N/4 --no-file-parallelism) — keep the two new api specs lean.