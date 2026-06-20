# Tasks: 041-quality-gates

**Tests**: This feature IS tests/infra; every task is a gate or its red-fixture proof. No api-client regen (no contract change). Use fresh orgs (randomUUID) — dev Postgres is never reset.

## Phase 0 — Setup
- T001 Add `"axe-core": "^4.10.x"` devDependency to apps/web/package.json (and apps/admin/package.json if admin gate is in-slice); run pnpm install.
- T002 [P] Create apps/web/src/test/a11y.ts exporting `expectNoA11yViolations(container)` (axe-core, WCAG 2a/2aa/21a/21aa/22aa, color-contrast disabled, throws rule id + target list).
- T003 [P] Mirror apps/admin/src/test/a11y.ts (only if admin gate built this slice; else defer).
- T004 Create repo-root scripts/ dir (none exists); add scripts/secret-scan-allow.txt with the existing fixture token literals.

## Phase 1 — US1 Accessibility gate (participant surfaces)
- T005 apps/web/src/pages/join/join.a11y.test.tsx: reuse renderPage + resolveAs('PARTICIPANT','OPEN') + the default branding handler; await findByLabelText then expectNoA11yViolations(container). Add the refusal (ENDED) state too.
- T006 [RED] Temporarily strip the <label htmlFor> (or img alt) and assert the gate throws ('label'/'image-alt'); record evidence; revert. Mark proof with an it.skip RED test kept as documentation OR remove.
- T007 apps/web/src/pages/session/consent-dialog.a11y.test.tsx: reuse consent-dialog.test.tsx MSW item() to render role=dialog/aria-modal; expectNoA11yViolations.
- T008 apps/web/src/pages/lobby/waiting.a11y.test.tsx: reuse lobby MSW (begin/own arrival) for WAITING + ADMITTED states; expectNoA11yViolations each.

## Phase 2 — US2 Tenant-isolation matrix
- T009 apps/api/test/tenant-isolation-matrix.spec.ts: seed orgA+orgB (createOrgWithOwner); export ISOLATION_MATRIX = [{label, method:'GET', path:(orgId)=>...}] for admin/billing/integrations/members/audit/analytics/files/recordings/consent/notifications/attendance/meetings/branding.
- T010 For each row: api(h,'GET',path(orgB.orgId),{token:orgA.owner.accessToken}) → expect 404 + body.code==='NOT_FOUND'.
- T011 Positive control: for each row api(h,'GET',path(orgB.orgId),{token:orgB.owner.accessToken}) → expect 200 (or 200/empty), so the matrix is not trivially-404.
- T012 [RED] Add one deliberately mis-scoped/leaky probe row, assert the matrix FAILS, then remove — proving it catches a leak.

## Phase 3 — US3 Security regression
- T013 apps/api/test/audit-pii-free-generalized.spec.ts: for one representative action per *_ACTIONS catalog (audit-recorder.service.ts list), record() with newValue carrying password/secret/token/sessionId + PII-shaped values; read row; assert no forbidden key survived.
- T014 [RED] Show that bypassing scrub (direct repository.create) leaks the key — proving the assertion is real; document, then keep only the through-recorder green path.
- T015 scripts/security-gate.mjs: (a) pnpm audit --audit-level=high --json → fail on new high/critical (allowlist); (b) secret-scan over `git diff` + staged using curated regex minus secret-scan-allow.txt; (c) shell `pnpm --filter @repo/api test -- audit-pii-free`. Single PASS/FAIL summary.
- T016 [RED] Plant a fake RAZORPAY_KEY_SECRET-shaped string in a tracked scratch file; run security-gate.mjs → non-zero exit; remove → zero exit. Record evidence.

## Phase 4 — Integration & docs
- T017 Root package.json: add `gate:security` and `gate` scripts (additive; existing scripts untouched).
- T018 CLAUDE.md Commands section: document `pnpm gate`/`pnpm gate:security`, the a11y gate surfaces, and that the isolation matrix is where to add a row for a new org-scoped surface.
- T019 Run the full gate: `pnpm -r typecheck && lint && test && build && pnpm gate:security` (api sharded). Confirm green.