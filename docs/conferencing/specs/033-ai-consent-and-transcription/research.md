# Phase 0 Research: AI consent & transcription (033)

Every design decision actually taken in the shipped module, with its rationale and the alternative rejected. The spec's FR-001..FR-008 + SC-001..SC-004 are the input; these resolutions are what the data-model, contracts, and tests build on. Grounded in the merged code under `apps/api/src/transcription/`, `apps/api/src/consent/ai-consent-gate.adapter.ts`, and `apps/api/test/transcription.e2e.spec.ts`.

Conventions reused from the scaffold (so we do not rediscover them):

- **Consent evaluation** is owned by 012 — `ConsentEvaluator.evaluate(...)` + `ConsentRequirementResolver` over the org's `ConsentPolicy`/`ConsentRecord`. This feature does NOT re-implement it; it adds a DISTINCT requirement-resolution path (`forMeetingAi`) and a gate adapter on top.
- **Encrypt-at-rest media** is owned by 008 — `OBJECT_STORAGE_PORT` (AES-256-GCM, filesystem default in dev) keyed by an opaque `storageKey`; the DB never holds bytes, only the key + a sha256 `contentHash`.
- **Server-authoritative retention** is the 008 `RecordingRetentionSweeper` shape — `@Cron(EVERY_MINUTE)`, env-gated, `FOR UPDATE SKIP LOCKED`, a guarded `updateMany` for exactly-once, hold-respecting; directly invocable in tests.
- **The `@Public` host session surface** is the 004/008/012 split — a 002 `meeting_host` token verified IN-HANDLER over the **raw** `PrismaClient` scoped by the token's `org` claim, never `@OrgScoped`/`TenantPrismaService`.
- **Audit emission** is the typed `*-events.ts` + `*_ACTIONS` registry + `AuditRecorder.KNOWN_ACTIONS` allowlist; secrets/PII structurally excluded.

---

## R1 — Reuse-vs-new-module: a NEW 008/012 SIBLING module, not an extension

**Decision.** Ship `apps/api/src/transcription/` as a **new module that OWNS the AI-transcription control plane** — a sibling of `RecordingModule` (008) and `ConsentModule` (012), not an extension of either. `TranscriptionModule` imports `AuthModule`, `RbacModule`, `AuditModule`, `ConsentModule`; it binds the object-store, ASR, summarization, and retention-policy seams locally.

**Rationale.** Transcription has its own lifecycle, its own models (`AiTranscriptionSession`/`Event`/`AiSummary`), its own controllers, and its own retention sweeper. Folding it into 008 or 012 would bloat those modules and couple unrelated lifecycles. The sibling boundary keeps each module's surface coherent and the import graph acyclic.

**Alternative rejected.** Extending `RecordingModule` (transcription "is just another recording artifact") — rejected: the AI-consent gate direction is the OPPOSITE of recording's, and summaries/SOAP-notes are a distinct artifact class; the shared mechanism is the `OBJECT_STORAGE_PORT` + retention shape, reused by composition, not inheritance.

---

## R2 — The AI-consent gate: a DISTINCT decision reusing the 012 evaluator with a distinct key

**Decision.** Whether transcription may start depends on a **DISTINCT AI-consent decision**, modeled as the `AiConsentGatePort` seam (`transcription/ai-consent-gate.port.ts`) with the real `AiConsentGateAdapter` (`consent/ai-consent-gate.adapter.ts`). The adapter resolves the meeting's required AI policy from the snapshot path **`appliedTemplateConfig.ai.consentNoticeKey`** (via `ConsentRequirementResolver.forMeetingAi`) — a SEPARATE `ConsentPolicy.key` from recording's `recording.consentNoticeKey` (FR-002) — then reuses the UNCHANGED 012 `ConsentEvaluator` over each applicable subject.

**Rationale.** AI processing is a legally distinct purpose from recording; accepting recording-consent must NOT grant AI-consent (FR-002, proven by the `RECORDING-CONSENT-DOES-NOT-GRANT-AI-CONSENT` invariant). Reusing the 012 evaluator means one source of truth for "has this subject accepted the latest effective version" — no parallel consent logic.

**Alternative rejected.** A single shared "media consent" decision covering both recording and AI — rejected: collapses two distinct purposes, would let one acceptance imply the other, and violates data-minimization/purpose-limitation (FR-002).

---

## R3 — Default-deny DIRECTION: AI is OPT-IN (the OPPOSITE of recording)

**Decision.** The gate's no-policy / unaccepted / ambiguous path is **BLOCKED** (FR-003). The applicable subjects are the **connected non-host participants** of the meeting's latest media session (`ParticipantMediaState` in `CONNECTING`/`CONNECTED`/`RECONNECTING`, role ≠ `HOST`). `ALLOWED` requires that a required AI-policy EXISTS **and** every such subject has accepted its latest effective version; a missing meeting, no required policy, or zero applicable subjects all return `BLOCKED`.

**Rationale.** Recording (008) defaults no-policy → ALLOWED (a safe default for an operator-controlled recording); AI is the reverse — no explicit opt-in means no AI processing. The headline guarantee (FR-001/SC-001) is that an unaccepted meeting yields **zero** transcript/summary artifacts.

**Alternative rejected.** Mirroring recording's no-policy → ALLOWED default — rejected: would silently permit AI processing whenever an org has not authored an AI policy, the exact failure FR-003 forbids.

---

## R4 — The pre-bind default adapter: `BlockedByDefaultAiConsentGateAdapter`

**Decision.** The port symbol `AI_CONSENT_GATE_PORT` has a default `BlockedByDefaultAiConsentGateAdapter` that returns `BLOCKED` for both `evaluateForStart` and `evaluateForSummary`. The real evaluator-backed `AiConsentGateAdapter` is bound + exported **once, by `ConsentModule`** (`{ provide: AI_CONSENT_GATE_PORT, useExisting: AiConsentGateAdapter }`); `TranscriptionModule` imports `ConsentModule` to consume it.

**Rationale.** The default-deny posture must hold even if wiring is incomplete — until the real gate is bound, EVERY start is blocked (AI can never accidentally be permitted). Binding the real adapter at the single `ConsentModule` site (the four-gate precedent) keeps the gate next to the evaluator it depends on.

**Alternative rejected.** A default adapter that returns ALLOWED, or binding the real gate inside `TranscriptionModule` — rejected: the former breaks AI-opt-in; the latter would force `TranscriptionModule` to depend on `ConsentEvaluator` internals (and risk a cycle, see R6).

---

## R5 — The ports + mock adapters (008 MediaServerPort precedent)

**Decision.** Four seams, each with a default adapter bound today, the live behavior a flagged follow-up:

| Port (symbol) | Default adapter (bound today) | Live follow-up (behind the flag) |
| --- | --- | --- |
| `TRANSCRIPTION_PORT` | `MockTranscriptionAdapter` — **deterministic** transcript bytes from the session ids | live ASR / caption streaming into the realtime gateway (`TRANSCRIPTION_ENABLED`) |
| `SUMMARIZATION_PORT` | `MockSummarizationAdapter` — **deterministic** GENERIC / SOAP-note draft | live Claude summarization |
| `OBJECT_STORAGE_PORT` | `FilesystemObjectStorageAdapter` (the 008 AES-256-GCM class, bound PRIVATELY here) | S3-compatible adapter |
| `TRANSCRIPTION_RETENTION_POLICY_PORT` | `DefaultTranscriptionRetentionPolicyAdapter` — finalize + per-vertical window, no legal hold | a 014-supplied org-configured policy |

The mocks return **PLAINTEXT bytes**; the service hashes (sha256) and stores them ENCRYPTED. Determinism is load-bearing: the same session always yields byte-identical plaintext, so encrypt→decrypt round-trips assert equality and the `contentHash` is reproducible.

**Rationale.** The control plane (consent gate → encrypt-at-rest → retention) is fully exercisable now with no live SFU/ASR/LLM (the standing "no live server in dev/tests" decision). The flag (`TRANSCRIPTION_ENABLED`, default `false`) gates only the future live binding; today the mocks are always used.

**Alternative rejected.** Wiring a live ASR/LLM now — rejected by the standing no-live-server decision and out-of-scope follow-ups; the seams make the swap a binding change with no behavior change.

---

## R6 — Cycle-break: the object store is a PRIVATE filesystem binding, not RecordingModule's export

**Decision.** `TranscriptionModule` binds its own `{ provide: OBJECT_STORAGE_PORT, useClass: FilesystemObjectStorageAdapter }` PRIVATELY (the 008 adapter CLASS, reusing the same env keys `RECORDING_ENC_KEY` / `RECORDING_STORAGE_DIR` under a DISTINCT `transcripts/` + `summaries/` key namespace) rather than importing `RecordingModule` to consume its exported binding.

**Rationale.** This is the plan's documented fallback that avoids importing `RecordingModule` (a consumer-heavy module) into `TranscriptionModule`. The distinct key namespace means transcripts/summaries never collide with recording blobs while sharing the encryption machinery. `ConsentModule`/`AuditModule`/`AuthModule`/`RbacModule` import no consumer of `TranscriptionModule`, so the graph is acyclic; the AI-consent gate's adapter is bound in `ConsentModule` (which imports no consumer) precisely so `TranscriptionModule → ConsentModule` is one-way.

**Alternative rejected.** Exporting `OBJECT_STORAGE_PORT` from `RecordingModule` and importing it — viable, but couples the two modules; the private binding is cleaner and matches the plan's stated preference.

---

## R7 — Request-scope discipline: raw client on the public path, TenantPrisma on admin LIST

**Decision.** The `@Public` host surface (`start`/`stop`/`summary`/`state`) resolves the 002 `meeting_host` token IN-HANDLER (`TokenService.verifyMeetingJoinToken(token, 'HOST')`), loads the meeting over the **raw** `PrismaClient`, asserts `meeting.organizationId === token.org && meeting.id === expectedMeetingId`, and scopes every query by that resolved `organizationId`. The admin LIST read uses the request-scoped `TenantPrismaService` (auto-scoped — a foreign org is empty). The admin CONTENT reads delegate to the service's explicit-`organizationId`-filtered default-deny path.

**Rationale.** The public path has no session JWT / membership, so `@OrgScoped`/`TenantPrismaService` (which need a `request.actor` membership) do not apply; the in-handler token verification over the raw client is the established 004/008/012 pattern and introduces no request-scoped dependency (so no cycle). The admin path IS a human/membership route, so it uses the tenant client.

**Alternative rejected.** Forcing the public path through `TenantPrismaService` — rejected: there is no membership to scope it by; the token's `org` claim is the authority, verified before any read.

---

## R8 — Idempotency mechanism

**Decision.** Three idempotency points:
1. **Start** reuses an existing `PENDING`/`ACTIVE` `AiTranscriptionSession` for the media session instead of minting a second (one live transcription per session).
2. **Summary** generation is idempotent per `(transcriptionSessionId, summaryType)` via the `@@unique` + an upsert — re-generation reuses the row, never duplicates.
3. **Retention deletion** is exactly-once via a **guarded `updateMany`** (`WHERE id = … AND status = 'FINALIZED'`): only a still-FINALIZED row is flipped to `DELETED_BY_RETENTION`; a second sweep / overlapping tick finds nothing and is a no-op (`FOR UPDATE SKIP LOCKED` on the claim).

**Rationale.** Article X/XII — server-authoritative, safe to retry, convergent under concurrency. The retention guarded-update is the same primitive the 008 sweeper uses; the `RETENTION-EXACTLY-ONCE` invariant proves a second sweep returns `0`.

**Alternative rejected.** Deleting on the claim without the status guard — rejected: an overlapping tick could double-handle a row; the guard makes the transition the exactly-once primitive.

---

## R9 — Encryption-at-rest + tamper-evidence

**Decision.** Transcript/summary bytes are stored via `OBJECT_STORAGE_PORT` (AES-256-GCM) under `transcripts/<org>/<id>` / `summaries/<org>/<id>`; the DB holds only `storageKey` + a sha256 `contentHash` over the **plaintext**. The `contentHash` rides the `FINALIZED` / `SUMMARY_GENERATED` events and the 009 hash-chained audit record, and **SURVIVES** retention deletion (the media goes, the integrity proof + the append-only `AiTranscriptionEvent` ledger + the consent records stay, FR-006).

**Rationale.** FR-004/SC-002 — stored blobs are never plaintext and decrypt back equal; FR-006/FR-008 — tamper-evidence outlives the media. The plaintext `contentHash` lets an auditor later verify a re-supplied transcript matches what was produced, even after the media is gone.

**Alternative rejected.** Storing plaintext, or hashing the ciphertext — rejected: the former violates Article XIII; hashing ciphertext would not let an auditor verify a re-supplied plaintext.

---

## R10 — Default-deny posture for the admin read, reusing `consent:read`

**Decision.** The admin transcript/summary CONTENT reads are `@OrgScoped() + @RequirePermission('consent:read')` (NO new RBAC permission — the 029/031 precedent) and are **default-deny + audited**: a success records `transcription.transcript_accessed`, a missing/cross-org/unavailable target records `transcription.access_denied` and throws `NOT_FOUND` (a cross-org transcript is indistinguishable from nonexistent — tenant isolation). The LIST read is permission-gated + tenant-scoped but NOT audited (the 008/009 read convention for the not-secret library).

**Rationale.** Article VI/VII/XIV — one authorization model, tenant isolation, every trust-relevant access on the 009 chain. Reusing `consent:read` keeps the RBAC matrix unchanged (no matrix churn); transcript access is consent-adjacent, so the same permission governs it.

**Alternative rejected.** A new `transcription:read` permission — rejected: needless matrix growth; `consent:read` already names the right authority. Auditing the LIST too — rejected: it carries no text, only facts; only the CONTENT read has evidentiary value.

---

## R11 — Audit emission: PII-free `transcription.*` through the 009 recorder

**Decision.** Add `TRANSCRIPTION_ACTIONS` to `@repo/shared/src/audit.ts` + typed constructors in `apps/api/src/audit/transcription-events.ts`, spread into `AuditRecorder.KNOWN_ACTIONS`. The eleven actions: `transcription.consent_decision | started | finalized | failed | blocked_no_consent | summary_generated | transcript_accessed | access_denied | retention_deleted | legal_hold_suppressed`. Every builder takes only ids / outcome / `contentHash` / a reason code — **never** transcript/summary text — and every event flows through the UNCHANGED `AuditRecorder` to the 009 hash-chained store. The dual-write pairs each audit record with an append-only `AiTranscriptionEvent` row.

**Rationale.** Article XIV + FR-008/SC — every trust-relevant action audited PII-free on the 009 chain; the `KNOWN_ACTIONS` allowlist makes an un-registered `transcription.*` emit throw (no silent unaudited action). The `AUDIT-PII-FREE` invariant scans every `transcription.*` payload for transcript/summary text fragments and asserts none.

**Alternative rejected.** A separate transcription audit table, or post-commit best-effort audit — rejected: no parallel audit store (009 owns integrity); a crash between commit and audit would leave an unaudited action.

---

## R12 — Retention policy: server-authoritative, idempotent, hold-respecting (Article X)

**Decision.** `TranscriptionRetentionSweeper` (`@Cron(EVERY_MINUTE)`, gated by `TRANSCRIPTION_RETENTION_SWEEP_ENABLED`, default `false`) mirrors the 008 sweeper: it first LOGS due+held rows as `legal_hold_suppressed` (the hold delays, never cancels), then claims due rows with `FOR UPDATE SKIP LOCKED`, deletes the transcript media + every related summary's media (idempotent — a missing key is a no-op), and flips the row via the guarded `updateMany`. The default policy window is `finalizedAt + TRANSCRIPTION_RETENTION_DEFAULT_DAYS` (default 30), overridable per vertical via `TRANSCRIPTION_RETENTION_DEFAULT_BY_VERTICAL` (a JSON map; a malformed value is the safe empty map). Tests call `sweepDueTranscriptions()` directly (no tick wait).

**Rationale.** Article X — server-decided, due-time-bucketed, idempotent, missed-tick-safe; the flag keeps the cron off in tests while the direct-invocation path proves exactly-once + hold-respect (`RETENTION-EXACTLY-ONCE`). The per-vertical override anticipates 014 supplying real org policy without a code change.

**Alternative rejected.** Deleting on a request path, or an unguarded cron — rejected: retention must be server-authoritative and exactly-once; a hold must suppress (delay) deletion, never lose the evidence.
