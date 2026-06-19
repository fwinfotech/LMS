# Feature Specification: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics`
**Status:** Draft
**Inputs:** `speckit-prompts/044-question-bank-rubrics/specify.md`

> Tech-AGNOSTIC. Describe behavior and outcomes — no framework, DB, HTTP status code, or class names.
> Cross-cutting requirements are inherited from the Definition of Done below; describe only what is
> unique to this feature.

## Summary

Give instructors a reusable, organization-wide library of questions they can tag and pull into any
assessment; let an assessment draw a random selection from a pool so each learner sees a different
but comparable form; add richer question kinds (long-text, numeric, matching, fill-in-the-blank,
file-upload); and let graders score against a structured rubric with partial and weighted
credit — so assessment authoring stops being copy-paste and grading reflects how much a learner got
right rather than all-or-nothing.

> **Context (why this slice exists):** This slice deepens assessment quality on top of two shipped
> features. **017-assessments-quizzes** stores each question *inline* on its owning assessment,
> supports only four objective kinds (single-choice, multiple-choice, true/false, short free-text),
> and explicitly defers long free-text and the richer types; it has **no question bank**.
> **019-grading-workflows** scores objective answers by **set-equality, all-or-nothing** (a
> multi-select is right only if the chosen set exactly matches the key), treats manual grading as a
> single overall score plus a free-form comment, and notes that a **structured rubric is not
> implemented** ("rubric" survives only as a code comment). This feature closes those gaps: a shared
> item library and pools (new), the deferred question types (from 017), and rubric-based
> partial/weighted scoring (the unaddressed half of 019). It reads captured answers from
> **018-submissions** but does not change how answers are captured.

## Clarifications

### Session 2026-06-20

- Q: When a banked item is edited, what happens to assessments already using it? → A: **Snapshot-on-add with explicit versioning** — adding a banked item copies its content into the assessment, so later bank edits never silently alter assessments (especially published ones learners have seen); editing the bank item produces a new version, and an assessment may opt in to re-sync to the latest version while in draft (fail-safe for assessment integrity and fairness).
- Q: Is a pool's random selection sampled once per attempt or re-sampled on each view? → A: **Sampled once at attempt start and fixed for that attempt** — the drawn set is bound to the attempt so re-opening or refreshing shows the same questions and answers bind correctly (universal LMS behavior; prevents reroll-to-skip).
- Q: What is the exact per-kind partial-credit rule, and does multiple-select use negative marking? → A: **Per-kind proportional credit, no negative marking by default (configurable per assessment)** — multiple-select earns (correct-selected − incorrect-selected) ÷ total-correct, floored at 0; matching earns correct-pairs ÷ total-pairs; multi-blank earns correct-blanks ÷ total-blanks; numeric is full-or-zero within tolerance/range; negative marking is off by default and opt-in per assessment (India-market expectation; avoids penalising guesses unless the author chooses).
- Q: Is a rubric mandatory to grade subjective items, or optional alongside free-form scoring? → A: **Optional with free-form scoring retained; rubric enforced only when attached, and an author may require a rubric per assessment** — long-text/file-upload items keep the existing free-form overall-score path by default, but if a rubric is attached the grader must complete it, and authors can configure an assessment to mandate rubric grading (configurable with a sensible default).

## User stories (priority order; each independently testable = a viable MVP)

- **P1 (MVP):** As an instructor, I want a reusable bank of questions for my organization that I can
  organize and reuse across assessments, so that I author once and stop copy-pasting questions.
  - Acceptance (Given/When/Then):
    - **Given** I author questions, **When** I save a question to the bank with a kind, prompt,
      points, correct answer(s) where applicable, and one or more tags, **Then** it is stored in my
      organization's library, independent of any single assessment, and can be found by tag.
    - **Given** a banked item, **When** I add it to one of my draft assessments, **Then** the
      assessment uses that item without me re-typing it, and the same item can be added to other
      assessments I own.
    - **Given** an item from another organization's bank, **When** I browse or search the library,
      **Then** I never see it — the bank is isolated to my own organization.

- **P2:** As an instructor, I want an assessment to pull a random selection from a pool of banked
  questions, so that different learners get different but equivalent forms and answer-sharing is
  discouraged.
  - Acceptance (Given/When/Then):
    - **Given** a pool defined by a tag or an explicit set of banked items, **When** I configure an
      assessment to draw N questions from that pool, **Then** the assessment is valid only if the
      pool holds at least N items, and each learner's attempt presents a random N-item selection.
    - **Given** two learners take the same pool-backed assessment, **When** each opens an attempt,
      **Then** each sees an independently selected set drawn from the pool, while the number of
      questions and the total available points are the same for both.
    - **Given** a take view, **When** a learner sees pool-drawn questions, **Then** correct answers
      are never revealed (the existing answer-key protection still holds).

- **P3:** As an instructor, I want to author the richer question kinds — long-text, numeric,
  matching, fill-in-the-blank, and file-upload — so that I can assess beyond simple choice and
  short-text questions.
  - Acceptance (Given/When/Then):
    - **Given** a draft assessment or a bank item, **When** I add a numeric question with an expected
      value and a tolerance (or an accepted range), **Then** answers within tolerance are treated as
      correct and answers outside it as incorrect.
    - **Given** a matching question, **When** I define left items and their correct right matches,
      **Then** a learner can pair them and the result reflects how many pairs are correct.
    - **Given** a fill-in-the-blank question, **When** I define one or more blanks each with accepted
      answers, **Then** each blank is checked independently.
    - **Given** a long-text or file-upload question, **When** a learner answers, **Then** the answer
      is captured for human grading and is not auto-scored.

- **P4:** As a grader, I want to score a submission against a structured rubric and award partial and
  weighted credit, so that learners receive an accurate result that reflects how much they got right
  rather than all-or-nothing.
  - Acceptance (Given/When/Then):
    - **Given** a rubric of criteria each with ordered performance levels carrying points, **When** I
      attach it to an assessment or a question and grade a submission, **Then** I select a level (and
      may add a comment) per criterion, and the earned score is computed from the chosen levels.
    - **Given** a multiple-select or matching question configured for partial credit, **When** a
      learner gets some but not all of it right, **Then** the question earns proportional points
      rather than zero.
    - **Given** criteria or questions carry weights, **When** the overall result is computed, **Then**
      each contributes in proportion to its weight, and the total reflects the weighting.
    - **Given** a submission I do not own (its course belongs to another instructor), **When** I try
      to grade it, **Then** the action is refused.

## Functional requirements

- **FR-001:** The system MUST let an authorized author create, edit, tag, and organize questions in
  an organization-scoped bank that exists independently of any assessment, so questions can be reused.
- **FR-002:** The system MUST keep every banked item, pool, and rubric isolated to the organization
  that owns it, with no cross-organization visibility or reuse.
- **FR-003:** The system MUST let an instructor add a banked item to a draft assessment they own
  without re-authoring it, and MUST allow the same item to be used by more than one assessment.
- **FR-004:** The system MUST snapshot a banked item's content into an assessment at the moment it is
  added, so subsequent edits to the bank item never silently alter assessments already using it
  (especially published assessments learners have seen). Editing a bank item MUST produce a new version
  of that item; an assessment in draft MAY explicitly opt in to re-sync a referenced item to its latest
  version, while published assessments retain the snapshot they were published with.
- **FR-005:** The system MUST let an instructor define a pool (by tag or an explicit set of banked
  items) and configure an assessment to draw a fixed number N of questions at random from it.
- **FR-006:** The system MUST refuse to make an assessment usable when a configured pool holds fewer
  items than the number it is asked to draw, and MUST explain the shortfall.
- **FR-007:** The system MUST present each learner an independent random selection from a pool, such
  that the question count and total available points are equal across learners for the same
  assessment. The selection MUST be sampled once at attempt start and then fixed for the lifetime of
  that attempt, so re-opening or refreshing the take view presents the same drawn questions and
  captured answers bind correctly; it MUST NOT be re-sampled on each view.
- **FR-008:** The system MUST support additional question kinds beyond the existing four: long free
  text, numeric (with an expected value and a tolerance or accepted range), matching (left items to
  their correct right matches), fill-in-the-blank (one or more blanks each with accepted answers),
  and file-upload.
- **FR-009:** The system MUST auto-score the objectively-evaluable new kinds — numeric (within
  tolerance/range) and fill-in-the-blank (per blank) and matching (per pair) — and MUST route
  long-text and file-upload answers to human grading without auto-scoring.
- **FR-010:** The system MUST never reveal correct answers, accepted values, tolerances, or match
  keys to a learner in any take view, for every question kind including the new ones.
- **FR-011:** The system MUST replace all-or-nothing scoring with partial credit where a question
  kind admits it: a partially-correct answer MUST earn points in proportion to how much is correct, per
  these per-kind rules — multiple-select earns (correct-selected − incorrect-selected) ÷ total-correct,
  floored at 0; matching earns correct-pairs ÷ total-pairs; multi-blank fill-in-the-blank earns
  correct-blanks ÷ total-blanks; numeric is full-or-zero within tolerance/range. Negative marking
  (penalising wrong selections below zero) MUST be off by default and MUST be opt-in configurable per
  assessment.
- **FR-012:** The system MUST let an author define a rubric as a set of criteria, each with an ordered
  list of performance levels that carry points, and MUST allow a rubric to be reused across
  assessments and items.
- **FR-013:** The system MUST let an authorized grader grade a submission against an attached rubric
  by selecting one level per criterion and optionally adding a per-criterion comment, and MUST
  compute the earned score from the selected levels.
- **FR-014:** The system MUST support weighting so that criteria within a rubric, and questions within
  an assessment, contribute to the overall result in proportion to their assigned weight rather than
  equally.
- **FR-015:** The system MUST restrict authoring of bank items, pools, and rubrics, and rubric-based
  grading, to authorized people (the owning instructor and organization administrators), and MUST
  refuse these actions for anyone else.
- **FR-016:** The system MUST keep grading idempotent: re-grading the same submission (including
  rubric-based grading) MUST result in exactly one grade whose value is determined solely by the
  recorded answers, the rubric selections, and the scoring rules — never a duplicate or double-count.
- **FR-017:** The system MUST record sensitive actions (rubric grade finalization, score override)
  in an append-only trail so they can later be reviewed.
- **FR-018:** The system MUST keep rubric grading optional by default: long-text and file-upload items
  retain the existing free-form overall-score path unless a rubric is attached. When a rubric is
  attached, the grader MUST complete it (one level per criterion) to finalize the grade. An author MAY
  configure an assessment to require rubric grading for its subjective items; this requirement is
  configurable with a non-mandatory default.

## Key entities (plain-language business concepts)

- **Bank item (library question):** a reusable question owned by one organization, independent of any
  assessment; carries a kind, prompt, points, correct answer(s)/accepted values where applicable, and
  tags. The same item may be referenced by many assessments.
- **Question kind (extended):** the catalog of supported kinds — the existing single-choice,
  multiple-choice, true/false, short-text plus long-text, numeric, matching, fill-in-the-blank, and
  file-upload — each with its own validity and scoring rules.
- **Pool:** a named selection source (by tag or explicit item set) and a draw count N; an assessment
  section backed by a pool presents N randomly selected items per learner.
- **Rubric:** a reusable grid of criteria, each with ordered performance levels carrying points (and
  optionally a weight); attachable to an assessment or a question and used to grade subjective work.
- **Rubric assessment (grading record):** the grader's per-criterion level choices and comments for
  one submission, from which the earned score is computed.
- **Scoring rule (partial/weighted):** the per-kind policy that turns a learner's answer into earned
  points — proportional for multiple-select/matching/multi-blank, within-tolerance for numeric — and
  the weighting policy that combines per-question/per-criterion points into an overall result.

## Success criteria (measurable, user-observable, ZERO technology nouns)

- **SC-001:** An instructor can author a question once and reuse it in at least 2 different
  assessments without re-typing it, in 100% of attempts.
- **SC-002:** Two learners taking the same pool-backed assessment each receive a distinct random
  selection while seeing the same question count and the same total available points, in 100% of
  cases.
- **SC-003:** An assessment configured to draw more questions than its pool contains is rejected with
  a clear message in 100% of cases.
- **SC-004:** A learner take view exposes correct answers, accepted values, tolerances, or match keys
  in 0% of responses, across every question kind including the new ones.
- **SC-005:** A partially-correct multiple-select, matching, or multi-blank answer earns a score
  strictly between zero and full marks in 100% of the partially-correct cases (no all-or-nothing).
- **SC-006:** A grader can produce a complete score for a submission by selecting one level per rubric
  criterion, and the earned score equals the sum implied by the selected levels in 100% of cases.
- **SC-007:** Re-grading the same submission up to 5 times in quick succession yields exactly 1 grade
  with an unchanged value, in 100% of cases.
- **SC-008:** A bank item, pool, or rubric created under one organization is visible to a different
  organization in 0% of cases, and a non-owning, non-administrator user grading or authoring is
  refused in 100% of cases.

## Assumptions

- Assumes feature **017 (assessments & quizzes)** is delivered — provides assessments, the four
  existing question kinds, point values, the draft→published lifecycle, and the answer-key-stripped
  take view this slice extends with the bank, pools, and new kinds.
- Assumes feature **019 (grading-workflows)** is delivered — provides auto-scoring of objective
  answers, the manual overall-score override, idempotent grading, and the grading audit trail; this
  slice replaces its all-or-nothing scoring with partial/weighted/rubric scoring and replaces the
  free-form-only manual path with structured rubric grading.
- Assumes feature **018 (submissions)** is delivered — provides the captured answers (per-question
  responses) that partial-credit and rubric scoring read; answer capture itself is unchanged here,
  though file-upload answers require an upload-capable answer (see open questions).
- Assumes feature **006 (tenancy & organizations)** is delivered — provides the organization scope
  every bank item, pool, and rubric is isolated to; and **008 (auth & authorization)** — provides the
  owning-instructor/admin resource-scoped checks.
- Assumes feature **007 (i18n)** is delivered — prompts, options, and rubric text are localized and
  timezone-correct per the inherited Definition of Done.
- Defaults: a banked item is reusable across many assessments; pools draw a fixed N; numeric uses an
  expected value plus tolerance/range; long-text and file-upload are human-graded only. The previously
  open product forks are now resolved in the Clarifications section: banked items are snapshot-on-add
  and versioned (FR-004); pool draws are sampled once per attempt and fixed (FR-007); partial credit is
  per-kind proportional with negative marking off by default (FR-011); rubric grading is optional by
  default and required only when a rubric is attached or the author mandates it (FR-018). File-upload
  answers rely on the upload-capable answer capture provided by feature 018-submissions.

**Implements** ASSESS-DEPTH; **satisfies** Articles II, III, IV, X.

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
