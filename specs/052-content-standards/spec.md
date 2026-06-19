# Feature Specification: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards`
**Status:** Draft
**Inputs:** `speckit-prompts/052-content-standards/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Let an institution reuse its existing learning content and external tool ecosystem inside Lumen:
import and play industry-standard course packages (SCORM 1.2 / 2004 and xAPI / Tin Can) and launch
external tools (LTI 1.3) from a lesson, with the learner's completion, interactions, and score flowing
back into native progress and grades — so a buyer's content library and specialist tools work without
re-authoring.

> **Context (why this slice exists):** this promotes the deferred placeholder `999-content-standards`
> (which is explicitly *nothing built* — no module, no models) into a real, buildable slice now that
> its upstream dependencies are stable. It extends `012-lessons-content`, which limits a lesson to
> text / video / file / embed blocks and **explicitly defers** "richer standards-based content
> (SCORM/xAPI/LTI)"; this slice adds those as new content kinds. It builds on `013-files-media` for
> package upload/scan/storage/delivery, on `016-progress-tracking` for completion write-back, and on
> `017-assessments-quizzes` / `019-grading-workflows` for score write-back. It closes the gap those
> specs leave open: standard packages and external tools currently cannot be imported, played, or
> graded inside a course at all.

## Clarifications

### Session 2026-06-20

- Q: Is the provider/tool role (Lumen exposed as an LTI tool/provider launched by a parent platform) in scope at launch, or consumer-only? → A: **Consumer/platform role only** — Lumen imports packages and launches external tools; exposing Lumen as a provider/tool is an explicit follow-up, not in this slice (keeps the slice bounded to the buyer's stated need of reusing existing content/tools).
- Q: Does importing a graded package / adding a tool auto-create its gradebook item, or must an instructor bind it to an existing assessment item? → A: **Configurable, defaulting to auto-create** — on import/placement the system creates a gradebook item bound 1:1 to the activity (mirroring 017/019 graded-item conventions), and the instructor MAY instead bind it to an existing assessment item; binding to a graded item is mandatory before any score is accepted (fail-closed: an unbound returned score is rejected, never silently dropped or written ambiguously).
- Q: Does SCORM 2004 support full sequencing & navigation rules at launch, or single-activity / flat playback first? → A: **Single-activity / flat playback first** — multi-activity packages play their activities in declared order without enforcing SCORM 2004 sequencing/navigation rules (pre/post-condition, rollup, choice/flow controls); full sequencing is deferred to a follow-up. SCORM 1.2 and single-SCO 2004 packages are fully supported.
- Q: Is the scope import-only, or import + export of packages? → A: **Import-only** — Lumen ingests and plays standard packages; exporting native Lumen content back out as a SCORM/xAPI package is out of scope for this slice and deferred to a follow-up.
- Q: When an external tool or package reports a score, who owns idempotency of the grade write-back when the same result is replayed? → A: **The score write-back is keyed on (organization, attempt, gradebook item)** so any retry, duplicate, or replay of the same result is a no-op (idempotent via the 019 grading path and the 003 outbox); a different score for the same attempt does not overwrite a finalized grade unless the standard's run-time model legitimately permits an updated attempt result, in which case the latest authenticated result for that same attempt supersedes — never producing a second grade.

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want to import a standard content package (SCORM or xAPI) into a
  course and have it become a playable lesson, so that existing third-party content works without
  re-authoring.
  - Acceptance (Given/When/Then):
    - **Given** a valid standard package within the allowed size and type, **When** I import it into a
      course I own, **Then** its declared structure is read, its assets are stored and made available
      through files & media, and it appears as a playable lesson in my curriculum.
    - **Given** a package that is malformed, unreadable, or fails its safety scan, **When** I import it,
      **Then** the import is refused with a clear, machine-readable reason and no playable lesson is
      created.
    - **Given** a course I do not own, **When** I attempt to import a package into it, **Then** the
      action is refused.

- **P2:** As a learner, I want my completion, interactions, and score from a standard package recorded,
  so that my progress and (where graded) my grade reflect what I actually did inside the package.
  - Acceptance (Given/When/Then):
    - **Given** I open an imported package, **When** I work through it, **Then** my session state
      (where I left off, my interactions) is preserved so I can resume.
    - **Given** the package reports completion and/or a score, **When** that result is received,
      **Then** my lesson completion is recorded once through progress, and where the lesson is a graded
      item, the score is written back through grading exactly once for that attempt.
    - **Given** the same completion/score result is reported again (retry, duplicate, or replay),
      **When** it is processed, **Then** my progress and grade are unchanged (no second or different
      result).

- **P3:** As an instructor, I want to launch an external tool from a lesson and receive its score, so
  that specialist third-party tools integrate without learners leaving the course.
  - Acceptance (Given/When/Then):
    - **Given** an external tool registered for my organization, **When** I add it to a lesson and a
      learner launches it, **Then** a secured launch occurs that asserts the learner's identity and
      role to the tool, and the learner uses the tool in context.
    - **Given** the tool returns a score for a launched activity, **When** that score is received,
      **Then** it is recorded against the learner's grade for the bound gradebook item with no manual
      entry, exactly once.
    - **Given** a launch or score message that fails identity/signature validation, **When** it is
      received, **Then** it is rejected and nothing is written to progress or grades.

- **P4 (follow-up — inferred):** As an institution, I want to expose Lumen content as a tool to a
  parent platform, so that Lumen can be embedded in an external course shell.
  - Acceptance: Lumen acts as the launched tool/provider for an external platform.
    **Not in this slice — this slice is the consumer/platform role only (Lumen imports packages and
    launches external tools); exposing Lumen as a provider/tool is an explicit follow-up.**

## Functional requirements

- **FR-001:** The system MUST let an authorized instructor import a SCORM 1.2 / 2004 package into a
  course they own, deriving the package's structure from its manifest and mapping it onto a lesson and
  its activities.
- **FR-002:** The system MUST let an authorized instructor import an xAPI (Tin Can) package and make it
  a playable lesson in the same way.
- **FR-003:** The system MUST validate every imported package at the boundary — structure, declared
  type, and integrity — and MUST refuse, with a clear machine-readable reason, any package that is
  malformed, oversized, of a disallowed type, or that fails its safety scan; no playable lesson results
  from a rejected package.
- **FR-004:** The system MUST store package assets through the platform's files-and-media capability so
  that package bytes never traverse the main request path and assets follow the standard scan →
  available lifecycle before a learner can open them.
- **FR-005:** The system MUST present an imported package to a learner as a playable lesson activity and
  MUST run it in an isolated runtime that exposes the standard's run-time data model (e.g. completion,
  success, score, location/suspend state) without granting the package access to other learners' data
  or other organizations' content.
- **FR-006:** The system MUST persist a per-learner, per-attempt session for an imported package —
  capturing at least completion state, success/score, and resume/suspend data — so a learner can leave
  and return without losing progress.
- **FR-007:** For xAPI content, the system MUST capture the learner's statements into a per-organization
  learning record store and derive completion/score from the relevant statements.
- **FR-008:** When an imported package reports completion, the system MUST record the corresponding
  lesson completion through the native progress capability, at most once per attempt.
- **FR-009:** When an imported package reports a score for a lesson that is a graded item, the system
  MUST write that score back through the native grading capability exactly once per attempt, and MUST
  treat repeated or replayed reports of the same result as having no further effect.
- **FR-010:** The system MUST let an authorized administrator register an external tool for their
  organization, recording the tool's issuer/client identity, its launch and (optional) content-selection
  endpoints, and its grade-return configuration.
- **FR-011:** The system MUST let an instructor place a registered external tool into a lesson, and MUST
  let a learner launch it through a secured launch flow that asserts the learner's verified identity,
  role, and course context to the tool, scoped to the learner's organization.
- **FR-012:** The system MUST support an optional content-selection ("deep linking") step in which an
  instructor picks a specific resource from the external tool to embed in the lesson.
- **FR-013:** The system MUST accept a score returned by an external tool for a launched activity, verify
  its authenticity and association with a real launch, and record it against the learner's grade for the
  bound gradebook item, exactly once.
- **FR-014:** The system MUST reject any launch, statement, or score message that fails identity or
  signature/integrity validation, writing nothing to progress or grades and recording the rejection.
- **FR-015:** The system MUST isolate all imported packages, package sessions, learning records, tool
  registrations, launches, and returned scores to a single organization, with no cross-organization
  read or write path.
- **FR-016:** The system MUST bind each gradable package or external-tool activity to exactly one
  gradebook item so that a returned score maps unambiguously to a single grade. On import of a graded
  package or placement of a gradable tool, the system MUST by default auto-create a 1:1 gradebook item
  bound to the activity (following the graded-item conventions of features 017/019), while letting the
  instructor instead bind it to an existing assessment item. A returned score MUST NOT be accepted for
  an activity that is not bound to exactly one gradebook item — an unbound score is rejected and
  recorded, never silently dropped or written ambiguously (fail-closed).
- **FR-017 (inferred):** For this slice the system MUST support single-activity playback and, for
  multi-activity packages, MUST play activities in their declared order (flat playback) without
  enforcing SCORM 2004 sequencing & navigation rules (pre/post-condition, rollup, choice/flow control).
  SCORM 1.2 and single-SCO SCORM 2004 packages are fully supported. Full SCORM 2004 sequencing &
  navigation is deferred to a follow-up.
- **FR-018 (follow-up — inferred):** The system MAY expose Lumen as a tool/provider launched by an
  external platform. *Not in this slice (consumer/platform role only).*

## Key entities (plain-language business concepts)

- **Content Package:** an imported SCORM or xAPI bundle belonging to one organization; carries its
  manifest-derived structure, its stored assets, the standard and version it conforms to, and a mapping
  to the lesson/activities it becomes.
- **Package Session (Attempt):** a single learner's run of an imported package; carries completion
  state, success/score, captured interactions, and resume/suspend data; feeds progress and (when
  graded) grading.
- **Learning Record (xAPI Statement):** a recorded statement of what a learner did inside xAPI content,
  held in a per-organization learning record store; the source from which completion/score is derived.
- **External Tool Registration:** an external tool a course may launch; carries the tool's issuer/client
  identity, launch and content-selection endpoints, and grade-return configuration; belongs to one
  organization.
- **Tool Launch:** a record of a learner launching a registered tool from a lesson — who, which tool,
  which lesson/context, and the launch's outcome.
- **Returned Score (Score Line):** a score reported by a package or external tool for a launched
  activity, mapped to exactly one gradebook item and written back once.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can import a valid standard package and a learner can open it as a lesson in
  3 steps or fewer.
- **SC-002:** 100% of completion and score results reported by an imported package update the learner's
  progress and grade exactly once — no loss and no duplication, including under retried or replayed
  reports.
- **SC-003:** A learner can launch a registered external tool and have its returned score reflected in
  their grade with no manual entry.
- **SC-004:** A learner can leave an in-progress package and return to the same point 100% of the time
  (resume/suspend state is preserved across sessions).
- **SC-005:** 0 packages that are malformed, oversized, of a disallowed type, or that failed their
  safety scan are ever made playable to a learner.
- **SC-006:** 0 cross-organization accesses to packages, sessions, learning records, tool
  registrations, launches, or returned scores succeed across the full test suite.
- **SC-007:** 0 launches, statements, or scores that fail identity/integrity validation result in any
  write to progress or grades.

## Assumptions

- Assumes feature 012 (lessons & content) is delivered (provides the lesson/curriculum these packages
  and tools attach to as new content kinds — kinds 012 explicitly deferred to this slice).
- Assumes feature 013 (files & media) is delivered (provides direct-to-storage upload off the request
  path, the malware/type-mismatch safety scan, the scan→available lifecycle, and time-limited delivery
  links that package assets ride on).
- Assumes feature 016 (progress tracking) is delivered (provides the single completion signal this
  slice writes lesson completion into) and features 017 (assessments) + 019 (grading workflows) are
  delivered (provide the gradebook item and the idempotent score write-back path).
- Assumes feature 006 (tenancy) provides the organization scope every package/tool/launch is isolated
  to, feature 008 (auth) provides the verified learner/instructor identity and role asserted at launch,
  and feature 003 (jobs & events foundation) provides off-request-path unpacking/validation and the
  outbox for completion/score events.
- Scope is the **consumer/platform role** (Lumen imports packages and launches external tools);
  exposing Lumen *as* an external tool/provider is a follow-up.
- Arch §16 packaging/transcode constraints must be confirmed during planning; whether any package media
  is transcoded (vs. delivered as-is) is deferred to the plan.
- Scope is **import-only**: Lumen ingests and plays standard packages; exporting native Lumen content
  back out as a SCORM/xAPI package is out of scope for this slice and deferred to a follow-up.

**Implements** STD; **satisfies** Articles IV, IX, X, XIV, XVIII (and V cross-cutting for launch/
signature validation).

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
