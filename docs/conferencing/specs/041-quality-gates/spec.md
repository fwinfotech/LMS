# Feature Specification: Continuous Quality & Trust Verification Gates

**Feature Branch**: `041-quality-gates`
**Created**: 2026-06-20
**Status**: Draft
**Input**: "Continuous QUALITY/TRUST verification gates: automated accessibility tests on the key participant surfaces; a reusable tenant-isolation property harness; a security regression check (dependency audit + secret-scan over the diff + the audit PII-free assertion generalized). Add the gates to the repo gate scripts/docs. The gates themselves must FAIL on a real violation."

## Overview
This is **test + repo-script infrastructure, not a runtime feature**. It ships **no module, no controller, no DTO, no schema, no migration, no audit action, no RBAC permission, no port, no cron**. It adds three always-on verification gates that make existing constitutional guarantees *continuously enforced* rather than per-feature-rediscovered: **accessibility** (Article IX), **tenant isolation** (Article VII), and **audit PII-freeness** (Article XIV) — plus a **security regression** script (dependency audit + secret-scan). Every gate is proven to actually fail on a real violation via a deliberate red fixture that is then removed or skipped, so the gate is never vacuous.

The repo's quality gate today is the documented chain `pnpm -r typecheck && lint && test && build` (root package.json). There is **no turbo.json, no .github CI, no husky** — 041 extends the chain (adds `pnpm gate` + `pnpm gate:security`) and documents the new test gates; it does **not** introduce CI (that is a flagged follow-up).

## User Stories
- **US1 — Accessibility gate (participant surfaces).** As a person with assistive-tech needs joining a meeting, every participant entry surface (join, consent, lobby) is free of WCAG 2.2 AA structural violations, enforced automatically on every test run. Acceptance: axe-core over the rendered JoinPage/ConsentDialog/WaitingPage reports zero violations; a deliberately broken surface (missing label/alt) makes the gate fail.
- **US2 — Tenant-isolation matrix.** As a security reviewer, a single declarative matrix asserts org A can never read org B across a representative org-scoped route per domain, and new surfaces are added as one matrix row. Acceptance: org A token on org B path → 404 + code NOT_FOUND for every row; org B token on its own path → 200; a mis-scoped probe row makes the matrix fail.
- **US3 — Security regression gate.** As a maintainer, a single script flags new high/critical dependency advisories, secrets introduced in the diff, and any audit payload that would carry a forbidden key. Acceptance: a planted fake secret fails the scan; a poisoned audit payload is proven scrubbed; the script exits clean on a clean tree.

## Functional Requirements
- FR-001 An a11y helper runs axe-core with the WCAG 2.2 AA structural ruleset (wcag2a/2aa/21a/21aa/22aa), color-contrast disabled (jsdom cannot compute it), and throws listing rule id + node target on any violation.
- FR-002 A11y gates exist for JoinPage, ConsentDialog, WaitingPage reusing the existing renderPage + openapi-msw handlers.
- FR-003 A reusable ISOLATION_MATRIX in apps/api/test enumerates one representative org-scoped GET per domain and asserts cross-org → 404 + code NOT_FOUND.
- FR-004 The matrix includes a positive control (own-org → 200) so it cannot pass by 404-ing everything.
- FR-005 A generalized audit-PII spec records one representative action per *_ACTIONS catalog with forbidden-key payloads and asserts the stored row carries none.
- FR-006 A scripts/security-gate.mjs runs pnpm audit (advisory + allowlist, hard-fail only on new high/critical), a diff secret-scan (curated regex + fixture allowlist), and the PII backstop spec.
- FR-007 Root package.json exposes `gate:security` and `gate`; CLAUDE.md documents the gates.
- FR-008 Each gate is accompanied by evidence it fails on a real violation (red fixture proven then removed/skipped).

## Success Criteria
- SC-001 (FR-001/002) The three participant surfaces produce zero WCAG-AA structural violations; the gate fails when a label/alt is removed.
- SC-002 (FR-003/004) Every matrix row: cross-org 404+NOT_FOUND; own-org 200; a leaky probe row fails.
- SC-003 (FR-005) Every registered audit catalog has at least one action proven to scrub forbidden keys.
- SC-004 (FR-006) A planted secret fails security-gate.mjs; a clean tree passes; dependency advisories are surfaced.
- SC-005 (FR-007) `pnpm gate` runs the full chain incl. security gate; docs reflect it.

## Out of Scope
- Real-browser/contrast a11y (jsdom cannot compute contrast) — follow-up via Playwright+axe.
- A11y coverage of admin surfaces beyond participant entry — follow-up.
- A GitHub Actions CI workflow / pre-commit hook — no .github or husky exists; follow-up.
- Value-side PII proof (free-text, not keys) — by-construction in typed builders; static-read follow-up.

## Assumptions
- axe-core (^4.10) is added as a devDependency to apps/web (and apps/admin if the admin gate is built); it has no native postinstall so pnpm allowBuilds is unaffected.
- The dev Postgres is never reset between runs; the matrix seeds two fresh orgs (randomUUID) per run.