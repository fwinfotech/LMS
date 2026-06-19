# Tasks: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards` · plan: `specs/052-content-standards/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/content-standards` with `domain/`, `application/`,
  `infrastructure/`, `presentation/` folders and `content-standards.tokens.ts` injection tokens
  (`PACKAGE_REPOSITORY`, `SESSION_REPOSITORY`, `LEARNING_RECORD_REPOSITORY`, `TOOL_REPOSITORY`,
  `PLACEMENT_REPOSITORY`, `LAUNCH_REPOSITORY`, `BINDING_REPOSITORY`, `SCORE_REPOSITORY`,
  `PACKAGE_STORAGE_PORT`, `MANIFEST_PARSER_PORT`, `COMPLETION_WRITE_BACK_PORT`, `GRADE_WRITE_BACK_PORT`,
  `GRADEBOOK_ITEM_PORT`, `LTI_SIGNER_PORT`, `JWKS_VERIFIER_PORT`). [STD]
- [ ] T002 [setup] Add module config (max package size, allowed package MIME types, `suspendData` size
  cap, signed-delivery TTL reuse of 013's 15-min default, LTI platform private key `kid` from secrets
  manager) under `apps/api/src/modules/content-standards/content-standards.config.ts`; never log the
  private key. [STD]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add Prisma enum `PackageStandard` (`scorm_12` | `scorm_2004` | `xapi`) and models
  `ContentPackage`, `PackageSession`, `LearningRecord`, `ExternalToolRegistration`, `ToolPlacement`,
  `ToolLaunch`, `GradableBinding`, `ScoreLine` in `packages/database/prisma/schema.prisma` with the
  tenant-aware indexes/uniques from data-model.md (`PackageSession @@unique([tenantId, learnerId,
  lessonId, attemptNumber])`, `ExternalToolRegistration @@unique([tenantId, issuer, clientId])`,
  `ToolLaunch @@unique([tenantId, nonce])`, `GradableBinding @@unique([tenantId, activityType,
  activityId])`, `ScoreLine @@unique([tenantId, attemptId, gradebookItemId])`); generate the migration;
  update the test-harness TRUNCATE list. [STD]
- [ ] T011 [schema] Widen the 012 `content_block` `kind` allowed set to include `scorm` and `lti` (the
  block's existing nullable reference column carries `packageId` / `toolPlacementId`) — validation only in
  `apps/api/src/modules/lessons/domain/content-block.ts`, no schema column change. [STD]
- [ ] T012 [test] Schema/invariant test: the five uniques hold (duplicate `(tenant, attempt, item)`
  `ScoreLine`, duplicate `(tenant, activityType, activityId)` binding, duplicate `(tenant, nonce)` launch
  all rejected) and cross-tenant reads of each table return 0 —
  `apps/api/src/modules/content-standards/__tests__/content-standards.schema.test.ts`. [STD]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value object `ScaledScore` (clamp to `[0,1]`; constructors from SCORM
  `cmi.score.scaled`, derived xAPI `result.score.scaled`, and LTI AGS `scoreGiven`/`scoreMaximum`) in
  `apps/api/src/modules/content-standards/domain/scaled-score.ts`. [STD]
- [ ] T021 [test] Unit: `ScaledScore` clamps out-of-range, derives the same value across all three source
  shapes — `apps/api/src/modules/content-standards/domain/__tests__/scaled-score.test.ts`. [STD]
- [ ] T022 [domain] Value object `PackageStandard` (`scorm_12` | `scorm_2004` | `xapi`, derived-from-
  manifest guard, selects the runtime/derivation path) and `LaunchClaims` (validated `sub`/`roles`/
  `context`/`resource_link`/`nonce`, constructed only from principal + placement) in
  `apps/api/src/modules/content-standards/domain/package-standard.ts` and `launch-claims.ts`. [STD]
- [ ] T023 [test] Unit: `PackageStandard` derivation gating and `LaunchClaims` rejects client-supplied
  identity — `apps/api/src/modules/content-standards/domain/__tests__/launch-claims.test.ts`. [STD]
- [ ] T024 [domain] Runtime state machine helpers (completion/success derivation from a SCORM commit and
  from xAPI verbs `completed`/`passed`/`scored`) + ports `PackageStoragePort`, `ManifestParserPort`,
  `CompletionWriteBackPort`, `GradeWriteBackPort`, `GradebookItemPort`, `LtiSignerPort`,
  `JwksVerifierPort`, and the eight repository interfaces; typed errors `PackageForbiddenError` (403),
  `PackageNotFoundError` (404), `ToolAlreadyRegisteredError` (409), `SessionNotWritableError` (409),
  `ScoreUnauthenticatedError` (403), `ScoreUnboundError` (409), `LaunchRejectedError` (403/409),
  `ValidationFailedError` (422) in `apps/api/src/modules/content-standards/domain/`. [STD]
- [ ] T025 [test] Unit: completion/score derivation from SCORM commit and from xAPI statements; each typed
  error maps to its status — `apps/api/src/modules/content-standards/domain/__tests__/runtime-derive.test.ts`. [STD]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `ContentStandardsService.importPackage` (course-owner authz via `PolicyService`, register
  013 signed upload via `PackageStoragePort`, create `processing` `ContentPackage`, enqueue
  `content.package.import`) and `getImportStatus` (`ImportStatusView`) in
  `apps/api/src/modules/content-standards/application/content-standards.service.ts`; Clock + IdGenerator
  injected. [STD]
- [ ] T031 [test] Unit: import refuses a non-owner course, returns `processing`, enqueues once; status
  maps `ready`/`rejected`/`processing` — `apps/api/src/modules/content-standards/application/__tests__/import.test.ts`. [STD]
- [ ] T032 [app] `registerTool` (org-admin authz, reject duplicate `(issuer, clientId)` →
  `ToolAlreadyRegisteredError`) and `placeTool` (course-owner authz, create `ToolPlacement` + `lti` block,
  auto-create-or-bind a `GradableBinding` to a 017 gradebook item via `GradebookItemPort` when the tool
  declares AGS, else honor instructor `gradebookItemId`) in the same service. [STD]
- [ ] T033 [test] Unit: tool registration rejects duplicate + non-admin; placement auto-creates a 1:1
  binding when AGS, binds to the supplied item otherwise —
  `apps/api/src/modules/content-standards/application/__tests__/tooling.test.ts`. [STD]
- [ ] T034 [app] `openSession` (enrolled authz, refuse a non-`ready`/asset-not-`available` package, create
  or resume the `PackageSession`, build `PlayablePackageView` with a signed 013 delivery base + resumed
  location/suspendData) in the service. [STD]
- [ ] T035 [test] Unit: open refuses non-enrolled and non-clean package; resumes the existing attempt's
  location/suspendData — `apps/api/src/modules/content-standards/application/__tests__/open-session.test.ts`. [STD]
- [ ] T036 [app] `commitRuntime` (session-owner authz, refuse a closed/rejected package →
  `SessionNotWritableError`, persist completion/success/score/location/suspendData, on terminal completion
  call `CompletionWriteBackPort` at most once guarded by `completedWrittenBack`, upsert `ScoreLine` keyed
  `(org, attempt, item)` and route through `GradeWriteBackPort` exactly once, fail-closed reject an unbound
  score → `ScoreUnboundError`) in the service. [STD]
- [ ] T037 [test] Unit: re-committing the same terminal state writes 016 completion once and the score
  once; an unbound score is rejected and recorded —
  `apps/api/src/modules/content-standards/application/__tests__/commit-runtime.test.ts`. [STD]
- [ ] T038 [app] `ingestStatement` (validate LRS credential, append `LearningRecord` per-org, derive
  completion/score from the attempt's statements and fold into the session) in the service. [STD]
- [ ] T039 [test] Unit: a `completed`/`scored` statement set derives completion + score for the attempt; an
  invalid credential writes nothing — `apps/api/src/modules/content-standards/application/__tests__/xapi-ingest.test.ts`. [STD]
- [ ] T040 [app] `initiateLaunch` (persist `ToolLaunch` `initiated` with one-time `nonce` + `state`,
  redirect to the tool `loginUrl`) and `issueLaunch` (build `LaunchClaims`, sign the `id_token` via
  `LtiSignerPort`, mark `launched`; reject bad `state`/`nonce` → `ToolLaunch` `rejected`,
  `LaunchRejectedError`) in the service. [STD]
- [ ] T041 [test] Unit: launch issuance signs only principal-derived claims; a forged `state`/`nonce` is
  rejected and recorded — `apps/api/src/modules/content-standards/application/__tests__/lti-launch.test.ts`. [STD]
- [ ] T042 [app] `acceptDeepLink` (verify the tool JWT via `JwksVerifierPort` against the registered
  `jwksUrl`, persist `customClaims`/`resourceLinkId` on the placement) and `acceptAgsScore` (verify the
  tool token, match a real `ToolLaunch` → else `ScoreUnauthenticatedError`, upsert `ScoreLine` keyed
  `(org, attempt=launchId, item)`, fail-closed `ScoreUnboundError` when unbound, write back through 019
  exactly once) in the service. [STD]
- [ ] T043 [test] Unit: a forged AGS token / launch-less score is rejected; a valid score writes back once
  and replays no-op; an unbound score is rejected and recorded —
  `apps/api/src/modules/content-standards/application/__tests__/ags-score.test.ts`. [STD]

## Phase 5 — Infrastructure (adapters)
- [ ] T050 [infra] Prisma repositories for all eight models (tenant-filtered reads/writes, soft-delete on
  the mutable entities) in `apps/api/src/modules/content-standards/infrastructure/`; the `ScoreLine` upsert
  swallows the `(tenant, attempt, item)` P2002 → idempotent no-op; the completion write-back swallows 016's
  unique-index conflict → no second `LessonCompleted`. [STD]
- [ ] T051 [test] Integration against local Postgres: each repo round-trips tenant-scoped; duplicate
  `ScoreLine`/binding/launch upserts are no-ops —
  `apps/api/src/modules/content-standards/__tests__/repositories.integration.test.ts`. [STD]
- [ ] T052 [infra] `PackageStorageAdapter` over 013 `MediaService` (register upload, sign delivery base,
  read `available`), `GradebookItemAdapter` over 017, `CompletionWriteBackAdapter` over 016
  `ProgressService.recordCompletion`, `GradeWriteBackAdapter` over the 019 grade path (idempotent on
  `(org, attempt, item)`) in `apps/api/src/modules/content-standards/infrastructure/`. [STD]
- [ ] T053 [test] Integration: completion routes through 016 once, grade routes through 019 once and
  replay no-ops, delivery base is a signed 013 link —
  `apps/api/src/modules/content-standards/__tests__/write-back.integration.test.ts`. [STD]
- [ ] T054 [infra] `ManifestParserAdapter` (Zod-validates `imsmanifest.xml` / `tincan.xml` into the
  manifest VO — activities, `entryHref`, `graded` score model, derived `standard`) and
  `LtiSignerAdapter`/`JwksVerifierAdapter` (RS256 sign with the secrets-manager key; verify tool JWTs via
  JWKS) in `apps/api/src/modules/content-standards/infrastructure/`. [STD]
- [ ] T055 [test] Unit/integration: manifest parse accepts a valid SCORM 1.2 / 2004 / xAPI manifest and
  rejects malformed/unsupported with a machine-readable reason; sign→verify round-trips, a tampered JWT
  fails — `apps/api/src/modules/content-standards/__tests__/manifest-and-jose.test.ts`. [STD]
- [ ] T056 [infra] BullMQ `content.package.import` consumer on `apps/worker`
  (`apps/worker/src/jobs/content-package-import.ts`): download → parse manifest → extract/store assets via
  013 → map onto a lesson `scorm` block → `state: ready` + append `PackageImported` to the 003 outbox in
  one tx, or `state: rejected` with `rejectReason`; idempotent on `packageId`, retry-safe with DLQ. [STD]
- [ ] T057 [test] Integration: a valid package becomes `ready` and emits `PackageImported` once
  (idempotent on replay); a malformed/oversized/scan-infected package becomes `rejected` with the right
  `rejectReason` and no playable lesson —
  `apps/worker/src/jobs/__tests__/content-package-import.integration.test.ts`. [STD]

## Phase 6 — Presentation
- [ ] T060 [api] Authoring controller under `JwtAuthGuard` (`Idempotency-Key` on POSTs):
  `POST /v1/courses/:courseId/content-packages` (202), `GET /v1/content-packages/:packageId` (200
  `ImportStatusView`), `POST /v1/external-tools` (201), `POST /v1/courses/:courseId/lessons/:lessonId/
  tool-placements` (201), `POST /v1/tool-placements/:placementId/deep-link` (200); typed errors
  403/404/409/422; OpenAPI tag `content-standards` in
  `apps/api/src/modules/content-standards/presentation/authoring.controller.ts`. [STD]
- [ ] T061 [test] Contract/e2e: authoring routes return the documented statuses + typed error codes;
  `Idempotency-Key` is honored — `apps/api/src/modules/content-standards/__tests__/authoring.e2e.test.ts`. [STD]
- [ ] T062 [api] Learner-runtime controller under `JwtAuthGuard`:
  `GET /v1/lessons/:lessonId/package-session` (200 `PlayablePackageView`; 404 when not `ready`/asset not
  `available`) and `PUT /v1/package-sessions/:sessionId/runtime` (Zod-validated `completionStatus`/
  `successStatus`/`scoreScaled∈[0,1]`/`location`/bounded `suspendData`; 200; 409
  `SessionNotWritableError`; 422 rejected) in
  `apps/api/src/modules/content-standards/presentation/runtime.controller.ts`. [STD]
- [ ] T063 [test] Contract/e2e: open returns a resumable view and 404s a non-clean package; a replayed
  terminal commit is idempotent; a malformed runtime payload 422s and writes nothing —
  `apps/api/src/modules/content-standards/__tests__/runtime.e2e.test.ts`. [STD]
- [ ] T064 [api] External-boundary controllers (Zod guards + bespoke launch-credential / tool-JWT auth
  before the service): `POST /v1/xapi/statements` (200; 401; 422), `GET|POST /v1/lti/login`,
  `POST /v1/lti/launch` (403/409 `LaunchRejectedError`), `POST /v1/lti/deep-linking/response`,
  `POST /v1/lti/ags/line-items/:lineItemId/scores` (200; 401; 403 `ScoreUnauthenticatedError`; 409
  `ScoreUnboundError`; 422) in `apps/api/src/modules/content-standards/presentation/lti-xapi.controller.ts`. [STD]
- [ ] T065 [test] Contract/e2e: a malformed statement / forged launch / forged or unbound AGS score is
  rejected with its typed code and writes nothing to progress or grades —
  `apps/api/src/modules/content-standards/__tests__/lti-xapi.e2e.test.ts`. [STD]

## Phase 7 — Wire & cross-module
- [ ] T070 [wire] `ContentStandardsModule` imports `AuthModule`, `MediaModule` (013), `ProgressModule`
  (016), `AssessmentsModule` (017), `GradingModule` (019), `EnrollmentsModule` (015), `PolicyModule` (008)
  and `JobsModule`; provides `ContentStandardsService` + repositories/adapters and binds every token from
  T001; registers the `content.package.import` queue; registers `PackageImported` + `ScoreReturned` as
  outbox producers (003); confirms `LessonCompleted` stays owned by 016 (triggered via
  `CompletionWriteBackPort`, never re-emitted). [STD]

## Phase 8 — Frontend
- [ ] T080 [ui] `apps/web` learner package player: iframe-isolated SCORM API shim + xAPI runtime consuming
  `@repo/api-client` (`GET …/package-session`, `PUT …/runtime`, `POST /v1/xapi/statements`), resuming from
  `location`/`suspendData`; TanStack Query for server state; `@repo/design-tokens`/`ui-*`; i18n; WCAG 2.1
  AA; light/dark; `prefers-reduced-motion` — `apps/web/src/features/content-standards/`. [STD]
- [ ] T081 [test] Component/integration test: the player resumes to the saved point and a terminal commit
  surfaces completion — `apps/web/src/features/content-standards/__tests__/player.test.tsx`. [STD]
- [ ] T082 [ui] `apps/admin` tool-registration + package-import screens (register an external tool, import
  a package + poll `ImportStatusView`, place a tool into a lesson) via `@repo/api-client` + TanStack Query,
  design tokens, i18n, a11y — `apps/admin/src/features/content-standards/`. [STD]
- [ ] T083 [test] Component test: registration form validates and surfaces `409`/`422`; import screen
  reflects `processing`→`ready`/`rejected` — `apps/admin/src/features/content-standards/__tests__/admin.test.tsx`. [STD]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 AT-MOST-ONCE-COMPLETION: a `PackageSession` writes 016 completion at most once per attempt
  (guarded by `completedWrittenBack` + 016's `(tenant, learner, lesson)` unique index); replayed runtime
  commits are no-ops (FR-008, SC-002).
- [ ] INV-2 EXACTLY-ONCE-EFFECTIVE-SCORE: `ScoreLine` is unique on `(tenantId, attemptId,
  gradebookItemId)`; a replay of the same result is a no-op and a finalized grade is not overwritten except
  by a legitimately superseding result for the *same* attempt — never a second grade (FR-009/013, SC-002).
- [ ] INV-3 FAIL-CLOSED-BINDING: a `ScoreLine` is accepted only when a `GradableBinding` to exactly one
  gradebook item exists; an unbound returned score is rejected (`ScoreUnboundError`) and audited, never
  written (FR-016, SC-007).
- [ ] INV-4 NO-PLAYABLE-BEFORE-CLEAN: a learner may open a `ContentPackage` only when it is `ready` and its
  backing `MediaAsset` is `available`; a `rejected`/`processing` package yields no playable lesson
  (FR-003/004/005, SC-005).
- [ ] INV-5 AUTHENTICATED-LAUNCH/SCORE-ONLY: a launch, statement, or AGS score that fails identity/
  signature validation is rejected and recorded, writing nothing to progress or grades (FR-014, SC-007).
- [ ] INV-6 TENANT-ISOLATION: every package/session/record/tool/launch/score read/write filters by
  `tenantId` derived from the authenticated launch/session, not client input — 0 cross-org accesses
  succeed (FR-015, SC-006).
