# Requirements Checklist: AI consent & transcription (033)

**Purpose**: Map every functional requirement (FR) and success criterion (SC) in [spec.md](../spec.md) to its shipped status and the safety-invariant test(s) that prove it.
**Feature**: [spec.md](../spec.md) · **Status**: SHIPPED (merged to `main`) · **Reverse-documented** against the merged code.

## Content Quality

- [x] No implementation details leak into the spec (behavior-only; seam references to 008/012 are build-order obligations)
- [x] Focused on user value (AI captions/transcripts/SOAP-notes under consent + DPDP guarantees)
- [x] All mandatory sections present (User stories, FR-001..FR-008, Out of scope, SC-001..SC-004)

## Requirement Completeness

- [x] No `[NEEDS CLARIFICATION]` markers remain
- [x] Requirements testable and unambiguous
- [x] Success criteria measurable
- [x] Scope clearly bounded (live ASR/LLM streaming + frontend opt-out UX are explicit Out-of-scope follow-ups)

## Functional requirements → shipped status + proving test

All in `apps/api/test/transcription.e2e.spec.ts` unless noted; invariant names are the LOUDLY-named `it(...)` blocks.

- [x] **FR-001** NO-AI-PROCESSING-WITHOUT-CONSENT — a blocked start persists `BLOCKED_NO_CONSENT` and produces nothing.
  - `transcription.service.ts` `start()` runs `gate.evaluateForStart` FIRST; BLOCKED ⇒ a `BLOCKED_NO_CONSENT` row (`storageKey=null`, `contentHash=null`) + 403.
  - Test: **`NO-AI-PROCESSING-WITHOUT-CONSENT: unaccepted ⇒ BLOCKED_NO_CONSENT, no blob`** (asserts `status='BLOCKED_NO_CONSENT'`, `storageKey`/`contentHash` null, 403 `AI_CONSENT_NOT_SATISFIED`).
- [x] **FR-002** AI consent is a DISTINCT decision (separate `ConsentPolicy.key` from `ai.consentNoticeKey`).
  - `consent/ai-consent-gate.adapter.ts` resolves via `ConsentRequirementResolver.forMeetingAi` over `appliedTemplateConfig.ai.consentNoticeKey` (not recording's key).
  - Test: **`RECORDING-CONSENT-DOES-NOT-GRANT-AI-CONSENT: a separate key ⇒ still BLOCKED`**.
- [x] **FR-003** No-AI-policy path is BLOCKED (AI is opt-in).
  - Adapter: `requiredPolicyKeys.length === 0 ⇒ BLOCKED`; ambiguity / no subjects ⇒ BLOCKED. `BlockedByDefaultAiConsentGateAdapter` enforces the same pre-bind.
  - Test: covered by the same `NO-AI-PROCESSING-WITHOUT-CONSENT` invariant + the real-gate boot (no DI stub).
- [x] **FR-004** Transcript + summary stored encrypted-at-rest (AES-256-GCM `OBJECT_STORAGE_PORT`) with a sha256 `contentHash` over plaintext.
  - `start()/stop()/generateSummary()` use `storage.put` under `transcripts/<org>/<id>` / `summaries/<org>/<id>`; `createHash('sha256')` over plaintext.
  - Test: **`CONSENT-SATISFIED-PRODUCES: ACCEPTED ⇒ start→stop finalizes an ENCRYPTED transcript`** (storageKey shape; admin read decrypts back equal; `contentHash` matches).
- [x] **FR-005** Transcript/summary read is DEFAULT-DENY + AUDITED (`transcription.transcript_accessed`) + tenant-isolated.
  - `transcription-admin.controller.ts` `@OrgScoped + @RequirePermission('consent:read')`; `readTranscript/readSummary` record granted/denied; cross-org ⇒ `NOT_FOUND`.
  - Tests: **`TRANSCRIPT-ACCESS-DEFAULT-DENY-AND-AUDITED`** (permitted 200 + event recorded; HOST without `consent:read` → 403) and **`TENANT-ISOLATION: org B cannot read org A transcript (NOT_FOUND)`**.
- [x] **FR-006** Retention is server-authoritative + idempotent, honoring legal hold; `contentHash` + audit/lifecycle facts survive media deletion.
  - `transcription-retention.sweeper.ts` `@Cron` env-gated, `FOR UPDATE SKIP LOCKED`, guarded `updateMany` (exactly-once), hold-suppress logging; nulls media `storageKey`, preserves `contentHash` + events + consent.
  - Test: **`RETENTION-EXACTLY-ONCE: deletes media, preserves consent + events, honors hold`** (held ⇒ 0; lift ⇒ 1; `DELETED_BY_RETENTION`, `storageKey` null, `contentHash` not null, consent count unchanged, `RETENTION_DELETED` event added, second sweep ⇒ 0).
- [x] **FR-007** Summary is vertical-aware (SOAP_NOTE for THERAPY, GENERIC otherwise); generation idempotent per (transcript, type); re-checks consent.
  - `generateSummary()` re-runs `gate.evaluateForSummary` (withdraw ⇒ refuse); `summaryType` defaults from `verticalOf(meeting)`; upsert on `@@unique([transcriptionSessionId, summaryType])`.
  - Tests: **`SUMMARY-REQUIRES-CONSENT-TOO: withdraw after transcript ⇒ summary refused`** and **`SUMMARY-PRODUCES-SOAP-FOR-THERAPY: consent holding ⇒ a SOAP-note draft`**.
- [x] **FR-008** Every trust-relevant action audited PII-FREE; the event ledger is append-only.
  - `audit/transcription-events.ts` constructors carry only ids/outcome/`contentHash`/reason; `ai_transcription_event` is DB-hardened append-only (`migrations-extra/append_only.sql`).
  - Tests: **`AUDIT-PII-FREE`** (the `assertNoTextInAudit` helper scans every `transcription.*` payload for transcript/summary text fragments) and **`APPEND-ONLY: the ai_transcription_event ledger refuses UPDATE and DELETE`**.

## Success criteria → shipped status + proving test

- [x] **SC-001** A meeting with unaccepted AI consent yields zero transcript/summary artifacts.
  - Proven by **`NO-AI-PROCESSING-WITHOUT-CONSENT`** (no blob, no storageKey) + **`SUMMARY-REQUIRES-CONSENT-TOO`** (no FINALIZED summary).
- [x] **SC-002** Stored blobs are never plaintext and decrypt back equal.
  - Proven by **`CONSENT-SATISFIED-PRODUCES`** — the admin read decrypts to the mock plaintext and the `contentHash` matches the stop result (the AES-256-GCM `OBJECT_STORAGE_PORT` round-trip).
- [x] **SC-003** Cross-org/unpermitted reads are refused; every read is on the 009 chain.
  - Proven by **`TRANSCRIPT-ACCESS-DEFAULT-DENY-AND-AUDITED`** (refused for a non-permitted role; `transcription.transcript_accessed` recorded) + **`TENANT-ISOLATION`** (cross-org ⇒ 404).
- [x] **SC-004** The retention sweep is exactly-once and hold-respecting.
  - Proven by **`RETENTION-EXACTLY-ONCE`** (held ⇒ 0; deletes exactly 1; second sweep ⇒ 0).

## Cross-cutting backstops (041 generalized gates)

- [x] **Tenant isolation** — the per-feature `TENANT-ISOLATION` invariant above; the org-scoped admin read is also covered by the cross-cutting `ISOLATION_MATRIX` backstop (`apps/api/test/tenant-isolation-matrix.spec.ts`) if a representative row is added for `/orgs/{orgId}/transcriptions`.
- [x] **Audit PII-freeness** — `TRANSCRIPTION_ACTIONS` is in `KNOWN_ACTIONS`; the generalized `audit-pii-free-generalized.spec.ts` asserts a representative `transcription.*` action is scrubbed.

## Feature Readiness

- [x] All FRs have a proving safety-invariant test (named loudly, in `transcription.e2e.spec.ts`)
- [x] All SCs map to at least one invariant
- [x] No implementation detail in the spec leaks beyond build-order seam references

### Validation record (reverse-documentation, 2026-06-21)

Every FR/SC above was checked against the merged code (`apps/api/src/transcription/`, `apps/api/src/consent/ai-consent-gate.adapter.ts`, `packages/database/prisma/schema.prisma`, `packages/database/prisma/migrations-extra/append_only.sql`) and its LOUDLY-named invariant in `apps/api/test/transcription.e2e.spec.ts`. The shipped surface matches the spec; one note for the reader: the live-ASR caption streaming and the live Claude summarization remain behind `TRANSCRIPTION_PORT` / `SUMMARIZATION_PORT` with deterministic mock adapters bound today (the spec's explicit Out-of-scope follow-ups, gated by `TRANSCRIPTION_ENABLED`) — the control plane (consent gate → encrypt-at-rest → retention → default-deny audited read) is fully shipped and tested.
