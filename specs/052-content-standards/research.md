# Research: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards`

Brief record of the key decisions made building the slice, and the alternatives weighed. Several entries
note where the implementation deliberately narrows the source prompt's scope (carried into the plan's
Complexity Tracking). This slice promotes the deferred placeholder `999-content-standards` (explicitly
*nothing built*) into a real module, extending the built `media` (013), `lessons` (012), `progress`
(016), `assessments` (017) and `grading` (019) modules.

## Decisions

### D1 — One new module `content-standards`, packages become a new lesson block kind
**Chosen:** add `apps/api/src/modules/content-standards` (a single business capability) and extend 012's
`content-block.ts` `BLOCK_KINDS` from `['text','video','file','embed']` with two new kinds —
`scorm` and `lti` — each carrying a reference (`packageId` / `toolPlacementId`) rather than inline data,
mirroring how `video`/`file` carry only an `assetKey`. **Alternative:** a parallel "activity" aggregate
outside the lesson, or folding everything into `lessons`. **Why:** the spec requires an imported package
/ tool to "appear as a playable lesson" (FR-001/005/011); reusing the existing block-reference pattern
keeps the curriculum model uniform and lets `lessons.publishLesson` reuse its asset-availability gate.
The standards-specific logic (manifest parse, runtime data model, launch signing, write-back) is too
large for `lessons` and lives in its own module behind ports. (inferred)

### D2 — Package bytes ride 013's media lifecycle; unpacking is off the request path (003/007)
**Chosen:** the uploaded package `.zip`/`.pkg` is registered as a `MediaAsset` via `MediaService.register`
(direct-to-storage signed upload, never proxied through the API), goes through the existing
`ContentTypeVerifierPort` + `MalwareScanPort` `pending → scanning → available` lifecycle, and only then a
BullMQ job (`content.package.import`) on `apps/worker` downloads it, parses the manifest, extracts assets,
and marks the `ContentPackage` `ready`. **Alternative:** synchronous unpack inside the import request.
**Why:** Art. VII forbids long-running work on the request path; §16/013 mandates the scan→available
lifecycle before a learner can open content (FR-004, SC-005). The import request returns immediately with
a `processing` package; the job is idempotent (keyed on `packageId`) and retry-safe with the worker DLQ.

### D3 — Validate every external payload at the boundary with Zod (Art. XVIII)
**Chosen:** all *untrusted external* inputs — the SCORM/xAPI manifest (`imsmanifest.xml` → parsed →
Zod-checked shape), inbound SCORM/xAPI runtime commits, xAPI statements, the LTI 1.3 OIDC login/launch
JWT claims, LTI Deep Linking responses, and LTI AGS score callbacks — are validated with **Zod schemas at
the edge** before reaching any use case. Internal HTTP DTOs (instructor import/register requests) use the
standard `ValidationPipe` (`whitelist`/`forbidNonWhitelisted`). **Alternative:** trust the parser /
class-validator everywhere. **Why:** Art. XVIII explicitly names third-party webhooks/callbacks as
Zod-validated; a malformed/oversized/hostile package or a forged launch must be rejected with a
machine-readable reason and write nothing (FR-003/014, SC-005/SC-007).

### D4 — Per-learner-per-attempt `PackageSession` holds the standard runtime data model
**Chosen:** a `PackageSession` row per `(tenant, learner, lesson, attemptNumber)` persists the SCORM/xAPI
run-time data model elements this slice needs — `completionStatus`, `successStatus`, `scoreScaled`,
`location` (resume bookmark), and `suspendData` (opaque resume blob). The browser runtime (SCORM API
adapter / xAPI LRS endpoint) commits these via authenticated API calls; the server is the source of truth
for resume. **Alternative:** keep runtime state only client-side / in Redis. **Why:** FR-006 + SC-004
require resume "100% of the time" across sessions and devices; Art. VIII forbids depending on the cache
for correctness, so suspend/location persist in Postgres. Redis is used only as an optional read-through
cache of the active session.

### D5 — Completion write-back reuses 016 `ProgressService.recordCompletion`; no new completion path
**Chosen:** when a `PackageSession` first reaches a completed `completionStatus`, the module calls 016's
existing idempotent `ProgressService.recordCompletion(actor, courseId, lessonId)` for the package's lesson.
That call is already at-most-once on `(tenant, learner, lesson)` and emits `LessonCompleted` via the 003
outbox. **Alternative:** a second completion table / event. **Why:** FR-008 requires "at most once per
attempt" through the *native* progress capability; reusing 016's unique-index idempotency (its D2) gives
no-loss/no-duplication for free under retried/replayed runtime commits (SC-002), and keeps a single
`LessonCompleted` owner (Art. XIV).

### D6 — Score write-back is keyed on (org, attempt, gradebook item) and idempotent via the 019 grade path
**Chosen:** a returned score (SCORM `cmi.score`, derived xAPI result, or LTI AGS score) is recorded as a
`ScoreLine` upsert keyed `@@unique(tenantId, attemptId, gradebookItemId)`; the same key drives an
idempotent write through grading. A *finalized* grade is not overwritten by a replay; a legitimately
*updated* attempt result (where the standard's run-time model permits, e.g. a re-commit of the same SCORM
attempt) supersedes via "latest authenticated result for that same attempt", never creating a second
grade. **Alternative:** append every reported score / overwrite blindly. **Why:** the Clarifications fix
this exact semantics; FR-009/013/016 + SC-002 demand exactly-once-effective write-back. The 019 path
already records an `AuditRecord` (`grade.finalized`); this slice routes through it rather than writing
grades directly. (See D11 for the gradebook-item binding.)

### D7 — LTI 1.3 launch via OIDC third-party-initiated login + signed `id_token` (Art. V)
**Chosen:** implement the consumer/platform side of LTI 1.3 Core — an OIDC third-party-initiated login
(`/v1/lti/login`), a signed launch `id_token` (RS256, `kid` from the platform JWKS) asserting the
learner's `sub`, roles, and `context`/`resource_link` claims to the tool, with `nonce`/`state`
replay-protection persisted as a `ToolLaunch` record. Tool→platform calls (Deep Linking responses, AGS)
are verified against the tool's registered JWKS / client credentials. **Alternative:** LTI 1.1 OAuth1
signatures, or a bespoke launch. **Why:** the spec names LTI 1.3 and "asserts the learner's verified
identity and role to the tool" (FR-011); 1.3's OIDC + JWT model is the current standard and aligns with
Art. V (signature validation, no shared secrets in code — platform private key via secrets manager).
**Provider role (Lumen launched *by* a parent platform) is explicitly out of scope** (Clarifications,
FR-018) — consumer/platform only.

### D8 — xAPI statements land in a per-org Learning Record Store table; completion/score derived
**Chosen:** xAPI content's statements POST to an LRS endpoint (`/v1/xapi/statements`, Basic/OAuth2 per the
fetched launch credential) and persist as `LearningRecord` rows scoped by `tenantId` + `packageSessionId`;
completion/score are *derived* from the relevant verbs (`completed`/`passed`/`scored`) and folded into the
`PackageSession`. **Alternative:** treat xAPI like SCORM with a fixed data model, or call an external LRS.
**Why:** FR-007 requires a per-organization LRS and deriving completion/score from statements; an internal
append-style store keeps statements isolated (Art. IV) and avoids an external dependency for the MVP.
Statements are append-only in spirit but soft-deletable per Art. IX retention.

### D9 — Single-activity / flat playback; no SCORM 2004 sequencing in this slice
**Chosen:** SCORM 1.2 and single-SCO 2004 packages are fully supported; multi-activity packages play their
activities in declared manifest order (flat) **without** enforcing 2004 sequencing & navigation
(pre/post-condition, rollup, choice/flow). The manifest's `<organization>` activity tree is read for
ordering only. **Alternative:** implement the full IMS SS&N rules engine. **Why:** the Clarifications fix
this; SS&N is a large rules engine with no current buyer need (FR-017). Deferred to a follow-up; recorded
in Complexity Tracking.

### D10 — Import-only; no SCORM/xAPI export
**Chosen:** Lumen ingests and plays packages; exporting native content back out as a package is out of
scope. **Alternative:** a symmetric export pipeline. **Why:** Clarifications + Assumptions fix import-only;
export is a follow-up. No export endpoints or serializers are built.

### D11 — Gradebook item: auto-create 1:1 by default, instructor may re-bind; unbound score fail-closed
**Chosen:** on import of a *graded* package (manifest declares a masteryscore / score model) or placement
of a gradable tool (registration declares AGS), the module auto-creates a 1:1 gradebook item bound to the
activity, following 017/019 graded-item conventions; the instructor MAY instead bind to an existing
assessment item. A returned score for an activity **not** bound to exactly one gradebook item is
**rejected and recorded** (a `ScoreRejected` audit), never silently dropped or written ambiguously.
**Alternative:** always require manual binding, or accept unbound scores into a holding area. **Why:**
Clarifications + FR-016 fix "configurable, defaulting to auto-create" and fail-closed binding. (inferred
binding model where 017's gradebook-item shape is reused.)

### D12 — Tenant isolation on every package/session/record/tool/launch/score (Art. IV)
**Chosen:** every new model carries `tenant_id` with tenant-aware indexes; every query filters by tenant;
the SCORM runtime / xAPI LRS / AGS endpoints derive `tenantId` from the authenticated launch/session, never
from a client-supplied id. **Alternative:** infer org from the package. **Why:** FR-015 + SC-006 require
zero cross-org path; Art. IV mandates explicit application-layer tenant identity.

### D13 — Audit + observability on sensitive boundary actions (Art. II/IX/XIII)
**Chosen:** package import, tool registration, every launch, and every accepted/rejected score write an
append-only `AuditRecord` via the shared `AuditRecordPort` (as `media`/`grading`/`submissions` already do);
spans wrap manifest parse, the import job, launch signing, and AGS callbacks. **Why:** Definition of Done
(Art. II/IX/XIII); rejected launches/scores must be *recorded* (FR-014).

## Open follow-ups (carried, not blocking)
- Full SCORM 2004 sequencing & navigation (pre/post-condition, rollup, choice/flow control) (D9).
- Provider/tool role — exposing Lumen as an LTI tool launched by a parent platform (D7, FR-018).
- SCORM/xAPI **export** of native Lumen content (D10).
- cmi5 (the xAPI profile) and LTI **NRPS** (Names & Roles) / **ACS** beyond Core + AGS + Deep Linking.
- Media **transcode** of package video assets (delivered as-is for now; §16 transcode confirmed deferred).
- A persisted/derived progress cache and a Redis active-session cache if read volume demands (D4).
