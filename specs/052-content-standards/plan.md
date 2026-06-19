# Implementation Plan: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards`
**Inputs:** `speckit-prompts/052-content-standards/plan.md` · spec: `specs/052-content-standards/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). React 19 / RN New Arch for the learner
  package player and admin tool-registration UI (lands in the web/admin surfaces; the SCORM API adapter is
  a small browser shim consuming `@repo/api-client`).
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis/BullMQ, `@nestjs/swagger`;
  **Zod** for every untrusted external payload (Art. XVIII); `@repo/shared-kernel`
  (Clock/IdGenerator/`AuditRecordPort`, `NotFoundError`/`ValidationFailedError`), `@repo/jobs`
  (`appendToOutbox`, BullMQ queue + DLQ). Consumes the built `MediaService` (013), `ProgressService`
  (016), `AssessmentsService`/gradebook (017), `GradingService` (019), `EnrollmentsService` (015) and
  `PolicyService` (008). A JOSE/JWT lib (RS256, JWKS) for LTI 1.3 launch signing + tool-JWT verification.
- **Storage:** PostgreSQL — new models `ContentPackage`, `PackageSession`, `LearningRecord`,
  `ExternalToolRegistration`, `ToolPlacement`, `ToolLaunch`, `GradableBinding`, `ScoreLine` (+ enum
  `PackageStandard`), all tenant-scoped with tenant-aware indexes. Reuses 003 `outbox_event` and 013
  `media_asset`. Raw SQL only for the worker import job's set-based asset writes if needed; CRUD via Prisma.
- **Testing:** Vitest — unit (`ScaledScore` clamp/derive; manifest Zod parse accept/reject; SCORM↔xAPI↔AGS
  score normalization), integration (async import job ready/rejected; resume across sessions; idempotent
  completion + score write-back under replay; auto gradebook-item binding; LTI launch sign/verify),
  invariants-gate (fail-closed unbound score rejected; no playable package before clean; cross-tenant
  isolation; exactly-once score). Contract coverage via the shared OpenAPI emit + regenerated client.
- **Target Platform:** api (NestJS `modules/content-standards`) + worker (`content.package.import` job) +
  web/admin SPA (player + tool registration).
- **Project Type:** SpecKit "Web application" structure; touches `apps/api`, `apps/worker`,
  `apps/web`/`apps/admin`, and `packages/database` schema.
- **Performance Goals:** import-request acknowledged p95 < 300ms (work deferred to worker); package import
  job completes p95 < 30s for a typical (<200MB) package; package-session open / resume read p95 < 300ms;
  runtime commit p95 < 250ms; LTI launch issuance p95 < 400ms; learner-visible completion < 3s after a
  completed commit (inherits 016's budget).
- **Constraints:** tenant isolation (IV) on every package/session/record/tool/launch/score query, derived
  from the authenticated launch/session; resource-scoped authz in the application layer (V) — instructor
  owns the course to import/place, admin to register tools, learner runs only their own session; **Zod at
  the boundary** for every external payload (XVIII); domain invariants (II) — at-most-once completion,
  exactly-once-effective score, fail-closed binding, no-playable-before-clean; idempotent retry-safe import
  job + outbox events (VII/XIV); `Idempotency-Key` on non-idempotent POSTs, typed errors 403/404/409/422,
  `/v1` (X); no secrets/PII in logs, LTI private key in secrets manager (V); timestamps UTC (XV).
- **Scale/Scope:** consumer/platform role only; import-only; SCORM 1.2 + single-SCO 2004 full, multi-SCO
  flat playback; tens–hundreds of imported packages per org; package sizes to ~200MB (013 limits);
  bursty runtime commits during a learner session; LTI launches at course-session cadence.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Standards logic lives in the domain (manifest VO, `ScaledScore`,
      runtime state machine); use cases are pure (no HTTP/SQL/Redis in `ContentStandardsService`); every
      query carries `tenant_id`; resource-scoped authz from the principal via `PolicyService`; package
      bytes ride 013's off-request-path scan→available lifecycle; the import job is idempotent with a DLQ;
      completion/score write-back reuse 016/019's existing idempotent paths (single `LessonCompleted`
      owner); every untrusted external payload (manifest, runtime commit, xAPI statement, LTI login/launch
      /deep-link/AGS) is Zod-validated at the edge (Art. XVIII); typed errors; `Idempotency-Key`; `/v1`.
- [x] Gate 2 (post-design): re-checked. The scope reductions (consumer-only, import-only, flat playback /
      no SCORM 2004 sequencing, no cmi5/NRPS, deliver-as-is/no transcode, no Redis active-session cache)
      are recorded in Complexity Tracking — all are scope reductions or deferrals fixed by the spec's
      Clarifications, not constitution violations. The fail-closed binding and exactly-once score
      invariants are covered by `test:invariants:gate`.

## Design notes

- **data-model.md:** eight tenant-scoped entities + `PackageStandard` enum; VOs `ScaledScore`,
  `PackageStandard`, `LaunchClaims`; read models `PlayablePackageView`, `ImportStatusView`. Invariants:
  at-most-once completion write-back (guarded by `completedWrittenBack` + 016's unique index),
  exactly-once-effective score (`ScoreLine` unique `(tenant, attempt, item)`), fail-closed gradebook
  binding, no-playable-before-clean, authenticated-launch-only, tenant isolation. Events `PackageImported`
  + `ScoreReturned` via the 003 outbox; `LessonCompleted` stays owned by 016. One migration adds the
  tables/enum and widens the `content_block` kind set; no new append-only trigger.
- **contracts/:** REST under `/v1` — authoring (`POST …/content-packages`, `GET …/content-packages/{id}`,
  `POST /external-tools`, `POST …/tool-placements`, optional `…/deep-link`) and learner/external
  boundaries (`GET …/package-session`, `PUT …/runtime`, `POST /xapi/statements`, LTI `…/login`,
  `…/launch`, `…/deep-linking/response`, `…/ags/.../scores`). Typed errors 403 (authz/launch-rejected) /
  409 (already-registered / not-writable / unbound-score) / 422 (validation) / 404. `Idempotency-Key` on
  the non-idempotent POSTs. OpenAPI 3.1; `@repo/api-client` regenerated.
- **application:** `ContentStandardsService` use cases (`importPackage`, `getImportStatus`, `registerTool`,
  `placeTool`, `openSession`, `commitRuntime`, `ingestStatement`, `initiateLaunch`, `issueLaunch`,
  `acceptDeepLink`, `acceptAgsScore`). Transactional boundary: the import job and each score upsert wrap
  their write + outbox append in one tx; completion/score write-back delegate to 016/019.
- **infrastructure:** Prisma repositories for the eight models; `PackageStoragePort` over 013
  `MediaService`; `ManifestParserPort` (Zod); `CompletionWriteBackPort` (→016 `ProgressService`),
  `GradeWriteBackPort` + `GradebookItemPort` (→019/017), `LtiSignerPort`/`JwksVerifierPort` (JOSE/JWKS);
  BullMQ `content.package.import` consumer on `apps/worker` with `SELECT … SKIP LOCKED`-backed picking via
  the existing job infra; Redis only as an optional read-through session cache (never source of truth).
- **presentation:** thin controllers under `JwtAuthGuard` for authoring/runtime; the LTI + xAPI + AGS
  boundary controllers run Zod guards and bespoke auth (launch credential / tool JWT) before the service;
  DTOs typed; `Idempotency-Key` honored on POSTs.
- **frontend:** `apps/web` learner package player (iframe-isolated SCORM/xAPI runtime + resume) and
  `apps/admin` tool-registration + import screens, all via TanStack Query over `@repo/api-client`, design
  tokens / `@repo/ui-*`, i18n, WCAG 2.1 AA, light/dark, `prefers-reduced-motion`.
- **observability:** spans around manifest parse, the import job, launch signing, and AGS callbacks;
  structured logs with correlation IDs (no secrets/PII — launch JWTs and tool tokens redacted); metrics for
  import success/failure, runtime-commit latency, launch-reject count, AGS write-back latency/failures.
- **quickstart.md:** import a SCORM package, watch it become a playable lesson, run it (resume + complete +
  score), prove idempotent completion/score under replay, register + launch an LTI tool and receive an AGS
  score, and exercise the negative/tenant-isolation/fail-closed paths.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Consumer/platform role only — no LTI provider/tool role (Lumen launched by a parent platform) | Clarifications fix this; the buyer need is reusing existing content/tools inside Lumen | Building the provider side doubles the surface (key hosting, NRPS) with no current consumer; deferred (FR-018) |
| Import-only — no SCORM/xAPI export of native content | Clarifications + Assumptions fix import-only | An export pipeline (serializers, manifest emit) has no buyer need this slice; deferred (D10) |
| Single-activity / flat playback — no SCORM 2004 sequencing & navigation | Clarifications fix flat playback; SS&N is a large rules engine | Full pre/post-condition/rollup/choice/flow engine is unjustified for current packages; declared-order playback satisfies FR-017; deferred (D9) |
| Reuse 016 `ProgressService.recordCompletion` instead of a new completion path/event | FR-008 requires write-back through the *native* progress capability, at most once | A second completion table/event would duplicate 016's idempotency and split the single `LessonCompleted` owner (Art. XIV) |
| Reuse 019 grade path; `ScoreLine` upsert keyed `(org, attempt, item)` rather than a new grading flow | FR-009/013/016 + Clarifications fix exactly-once-effective, idempotent-on-replay write-back | A bespoke grade write would bypass 019's audit + idempotency and risk double-grading on replay |
| No media transcode of package video assets (delivered as-is via 013 signed links) | §16 transcode confirmed deferred (Assumptions); packages reference assets the player streams directly | Transcoding package internals adds a pipeline with no current requirement; revisit if §16 demands it |
| No Redis active-session cache as source of truth (Postgres holds suspend/location) | SC-004 needs resume 100% across devices; Art. VIII forbids cache-as-truth | A cache-only session would lose resume on eviction; Redis is at most a read-through accelerator |
| LRS is an internal per-org table, not an external/standalone LRS service | FR-007 needs a per-org store + completion/score derivation; an internal table keeps isolation (Art. IV) | An external LRS adds an integration dependency and a cross-org leakage surface for MVP scope |
| `GradableBinding` modeled in this slice rather than extending 017's gradebook item schema | Binding 1:1 with auto-create-or-rebind + fail-closed is standards-specific (D11) | Pushing the binding into 017 would couple two slices; the binding references the 017 item id without changing its schema |
