# Implementation Plan: Content Standards (SCORM / xAPI / LTI)

**Feature ID:** `999-deferred-content-standards`
**Inputs:** `speckit-prompts/999-deferred-content-standards.md` · spec: `specs/999-deferred-content-standards/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

> **DEFERRED — NO IMPLEMENTATION.** This is the *intended approach* outline only. No code, schema, or
> contracts exist for this feature (verified: no `content-standards` module; no SCORM/xAPI/LTI models in
> the Prisma schema). Do not execute this plan until the feature is promoted into the roadmap and arch §16
> packaging/transcode constraints are confirmed.

## Technical Context (fill all nine) *(intended — not yet decided)*

- **Language/Version:** TypeScript 5.9 strict (Node.js 24); React 19 for any embed/launch UI.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis/BullMQ (import jobs),
  @nestjs/swagger; Zod at the boundary for package manifests + LTI payloads; an LTI 1.3 / JWKS+OIDC
  library and a SCORM/xAPI parsing library (selection deferred). [NEEDS CLARIFICATION]
- **Storage:** PostgreSQL — new models for content packages, package attempts/results, LTI tool
  registrations, and LTI launch/score lines (all tenant-scoped). Package assets stored via files & media (013).
- **Testing:** Vitest — unit/integration/contract/invariant.
- **Target Platform:** api + worker (package import/transcode jobs); web for player embed and tool launch.
- **Project Type:** SpecKit backend module + 4-app monorepo extension for the player/launch UI.
- **Performance Goals:** [deferred — import latency and launch round-trip TBD].
- **Constraints:** tenant isolation (IV); boundary validation of all external packages/payloads (XVIII);
  results/launches via outbox/events (XIV); Idempotency-Key on non-idempotent POSTs + /v1 (X); consent
  gate where learner PII crosses to an external tool (VI).
- **Scale/Scope:** [deferred — depends on buyer content-library sizes].

## Constitution Check

- [ ] Gate 1 (pre-research): not run — feature deferred.
- [ ] Gate 2 (post-design): not run — no design phase executed.

## Design notes *(intended shape when promoted)*

- **New module:** `content-standards` behind import/launch **ports** (one port for package import, one for
  LTI launch + AGS write-back), so the SCORM/xAPI parser and LTI library stay behind adapters (Art. XII).
- **data-model.md:** content package, attempt/result, LTI tool registration, launch/score line; indexes;
  migrations; update the test-harness TRUNCATE list.
- **contracts/:** import endpoints, LTI OIDC-launch + deep-link + AGS callback routes in OpenAPI 3.1;
  typed errors (422 invalid package/payload, 403 consent, 409 transition); regenerate `@repo/api-client`.
- **application:** import use case (parse → map to 011/012 → store assets via 013); result-ingest use case
  (record into 016, write score via 019); LTI launch + AGS use cases. Emit events via the outbox (XIV).
- **infrastructure:** Prisma repos implementing the ports; SCORM/xAPI parser adapter; LTI library adapter
  (OIDC/JWKS/AGS); BullMQ queues for import/transcode; idempotent result/score ingest.
- **presentation:** thin controllers; validated DTOs; tenant + policy guards; Idempotency-Key on POSTs.
- **frontend:** package player embed + LTI launch screens via TanStack Query over `@repo/api-client`;
  design system; i18n; a11y.
- **observability:** spans + log fields for import jobs, launches, and score callbacks.
- **quickstart.md:** import a sample SCORM package and complete it end-to-end; launch a sample LTI tool.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Feature deferred — plan not executed | Out of committed 000–032 scope; arch §16 + buyer demand unconfirmed | Building speculatively would bake interop assumptions into 012/013 data models prematurely |
