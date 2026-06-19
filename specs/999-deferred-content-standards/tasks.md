# Tasks: Content Standards (SCORM / xAPI / LTI)

**Feature ID:** `999-deferred-content-standards` · plan: `specs/999-deferred-content-standards/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

> **DEFERRED — NO TASKS EXECUTED.** Nothing in this feature is built. The list below is the *intended*
> task outline for when the feature is promoted; every item is currently **out of scope**. Do not start
> these until promotion (see spec.md re-activation conditions) and arch §16 confirmation.

## Phase 0 — Promotion gate (must clear before any task runs)
- [ ] T000 [gate] Confirm buyer requirement pulls SCORM/xAPI/LTI into scope; confirm arch §16
  packaging/transcode constraints; verify 012/013/016 (+011/017/019) are stable. Add `STD` to the
  capability register and assign a roadmap slot.

## Phase 1 — Setup *(not started)*
- [ ] T001 [setup] Select SCORM/xAPI parser + LTI 1.3 (OIDC/JWKS/AGS) libraries; scaffold
  `content-standards` module. [STD]

## Phase 2 — Schema & data model *(not started)*
- [ ] T010 [schema] Prisma models (content package, attempt/result, LTI tool registration, launch/score
  line); migration; update test-harness TRUNCATE list. [STD]
- [ ] T011 [test] Schema/invariant test (tenant scoping; at-most-once result/score). [STD]

## Phase 3 — Domain (pure) *(not started)*
- [ ] T020 [domain] Package + attempt aggregates, LTI launch VO, import/launch ports, errors. [STD]
- [ ] T021 [test] Domain unit tests. [STD]

## Phase 4 — Application (use cases) *(not started)*
- [ ] T030 [app] Import (parse → map to 011/012 → store assets via 013); result ingest into 016; score
  write-back via 019; LTI launch + AGS. Emit via outbox. [STD]
- [ ] T031 [test] Use-case unit tests (clock injected; idempotent ingest). [STD]

## Phase 5 — Infrastructure (adapters) *(not started)*
- [ ] T040 [infra] Prisma repos; SCORM/xAPI parser adapter; LTI library adapter; BullMQ import/transcode
  queues. [STD]
- [ ] T041 [test] Integration test against local Postgres. [STD]

## Phase 6 — Presentation *(not started)*
- [ ] T050 [api] Import + LTI OIDC-launch/deep-link/AGS controllers; validated DTOs; guards; OpenAPI;
  Idempotency-Key. [STD]
- [ ] T051 [test] Contract/e2e test. [STD]

## Phase 7 — Wire & cross-module *(not started)*
- [ ] T060 [wire] Register module; cross-module ports into 012/013/016/019 via registries. [STD]

## Safety invariants (Art. II — must be in `test:invariants:gate`) *(intended)*
- [ ] INV-1 A package completion/score is applied to progress and grade at most once (no loss, no
  duplication) even on retry.
- [ ] INV-2 No content-standards record, package, or launch is accessible across organizations.
- [ ] INV-3 An external package/LTI payload that fails boundary validation changes no data.
