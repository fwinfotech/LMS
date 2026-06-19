# Feature Specification: Content Standards (SCORM / xAPI / LTI)

**Feature ID:** `999-deferred-content-standards`
**Status:** Deferred (placeholder — not built)
**Inputs:** `speckit-prompts/999-deferred-content-standards.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

> **DEFERRED BY DESIGN — NOTHING IS BUILT.** This document exists so the omission is explicit rather
> than silent (per the verification's "no silent caps" rule). There is no `content-standards` module
> in `apps/api/src/modules/`, and no SCORM / xAPI / LTI models in `packages/database/prisma/schema.prisma`
> (verified). The requirements below describe the *intended* future scope, not shipped behavior. Promote
> to a real feature before any of this is implemented.

## Summary

Let an institution reuse industry-standard learning content and tools: import third-party course
packages (SCORM 1.2 / 2004, xAPI / Tin Can) and launch external LTI 1.3 tools from a lesson, recording
the learner's interactions, results, and scores back into the platform's progress and grading — so a
buyer's existing content library and tool ecosystem works inside Lumen without re-authoring.

## Why deferred (re-activation conditions)

- **Not in committed scope:** content interoperability is not in the source architecture document's
  goals, domain, or use cases. It is a known institutional-buyer requirement, but explicitly outside the
  000–032 roadmap.
- **Open architectural constraints:** architecture §16 (files & media) may constrain packaging and
  transcode decisions; those specifics must be confirmed before design.
- **Re-activate when:** (a) a buyer requirement formally pulls SCORM/xAPI/LTI into scope, AND (b) arch
  §16 packaging/transcode constraints are confirmed, AND (c) the upstream slices it depends on (012, 013,
  016 — plus 011, 017, 019 for grade write-back) are stable. To promote: convert this placeholder into a
  numbered roadmap slot (e.g. M2/M5), add `STD` to the capability register, and produce a real
  `plan.md` + `tasks.md`.

## User stories (priority order; each independently testable = a viable MVP) *(intended — not built)*

- **P1 (MVP):** As an instructor, I want to import a standard content package (SCORM/xAPI) into a course,
  so that existing third-party content becomes a playable lesson without re-authoring.
  - Acceptance (Given/When/Then): Given a valid package, When I import it, Then its structure maps to
    course lessons, its assets are stored via files & media, and learners can open it.
- **P2:** As a learner, I want my interactions and completion/score from a standard package recorded, so
  that my progress and grade reflect what I did inside the package.
  - Acceptance (Given/When/Then): Given I complete an imported package, When it reports completion/score,
    Then my progress (016) and, where applicable, grade (019) are updated exactly once.
- **P3:** As an instructor, I want to launch an external LTI 1.3 tool from a lesson and receive its
  score, so that specialist tools integrate without leaving the course.
  - Acceptance (Given/When/Then): Given a configured LTI tool, When a learner launches it, Then an
    OIDC-secured launch occurs and any returned score (AGS) is written back to grading.

## Functional requirements *(intended — none implemented)*

- **FR-001:** The system MUST import a SCORM 1.2 / 2004 content package and map its structure to courses
  and lessons (depends on 011/012). [NEEDS CLARIFICATION: arch §16 packaging/transcode constraints]
- **FR-002:** The system MUST import an xAPI (Tin Can) package and store its assets via files & media (013).
- **FR-003:** The system MUST record learner interactions and results from imported packages into progress
  tracking (016), at most once per attempt.
- **FR-004:** Where a package reports a score, the system MUST write that score back through grading (019)
  for graded items (017).
- **FR-005:** The system MUST support LTI 1.3 tool launch from a lesson using OIDC launch and deep linking.
- **FR-006:** The system MUST accept LTI AGS (Assignment & Grade Services) score callbacks and record them
  against the learner's grade.
- **FR-007:** *(optional)* The system MAY expose Lumen as an LTI tool/provider to a parent LMS.
  [NEEDS CLARIFICATION: consumer-only vs. provider scope]
- **FR-008:** All external packages and LTI payloads MUST be validated at the boundary before use.
- **FR-009:** All content-standards data and launches MUST be isolated to a single organization.

## Key entities (plain-language business concepts) *(intended — not modeled)*

- **Content Package:** an imported SCORM/xAPI bundle; carries its manifest-derived structure, stored
  assets, and a mapping to course lessons; belongs to one organization.
- **Package Attempt / Result:** a learner's run of a package; carries interactions, completion state, and
  score, feeding progress and grading.
- **LTI Tool Registration:** an external tool a course can launch; carries issuer/client identity, launch
  and deep-link endpoints, and AGS configuration; belongs to one organization.
- **LTI Launch / Score Line:** a record of a launch and any returned score, mapped to a gradebook item.

## Success criteria (measurable, user-observable, ZERO technology nouns) *(intended)*

- **SC-001:** An instructor can import a valid standard package and a learner can open it as a lesson in
  3 steps or fewer.
- **SC-002:** 100% of completion/score reports from an imported package update the learner's progress and
  grade exactly once (no loss, no duplication).
- **SC-003:** A learner can launch a configured external tool and have its returned score reflected in
  their grade with no manual entry.

## Assumptions

- Assumes features 012 (lessons & content), 013 (files & media), and 016 (progress tracking) are
  delivered; plus 011 (courses), 017 (assessments), and 019 (grading) for score write-back.
- Adjacent slices: the 012 and 013 plans carry a [NEEDS CLARIFICATION] that content-packaging /
  interoperability (SCORM/xAPI/LTI) is deferred and must not be assumed by their data models — pending
  arch §16 confirmation and buyer demand.
- [NEEDS CLARIFICATION: import-only vs. import+export]; [NEEDS CLARIFICATION: LTI consumer-only vs.
  also provider].

**Implements** STD *(to be added to the capability register on promotion)*; **satisfies** Articles XVIII,
XIV, IV (and V, X) — *as intended; not yet realized.*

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
